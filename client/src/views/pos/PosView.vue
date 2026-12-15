<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import BrandLogo from '@/components/BrandLogo.vue';
import NavRail from '@/components/NavRail.vue';
import MenuCard from '@/components/MenuCard.vue';
import CashModal from '@/components/CashModal.vue';
import RejectReviewModal from '@/components/RejectReviewModal.vue';
import { reasonLabel } from '@/lib/rejectReasons';
import { useRejectAlarm } from '@/lib/orderAlerts';
import { useScrollLockWhile } from '@/lib/scrollLock';
import { signOutAndLeave } from '@/lib/session';
import SearchBox from '@/components/SearchBox.vue';
import { matchesQuery } from '@/lib/search';
import PizzaOptionsModal from '@/components/PizzaOptionsModal.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { ApiError } from '@/lib/api';
import { bangkokClock, formatTHB, formatTHBLong } from '@/lib/format';
import { groupOrderItems } from '@/lib/orderItems';
import { HALF_HALF_SIZES } from '@/lib/types';
import { DELIVERY_PLATFORMS, methodLabel, parseAppPrice, validOrderRef } from '@/lib/deliveryPlatforms';
import type { MenuCategory, MenuItem, Order, PaymentMethod } from '@/lib/types';
import type { LineOptions } from '@/stores/cart';
import { useAuthStore } from '@/stores/auth';
import { useCartStore } from '@/stores/cart';
import { useMenuStore } from '@/stores/menu';
import { useOrdersStore } from '@/stores/orders';

const auth = useAuthStore();
const menu = useMenuStore();
const cart = useCartStore();
const orders = useOrdersStore();
const router = useRouter();

const categories: Array<{ key: 'ALL' | MenuCategory; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'SIGNATURE_PIZZA', label: 'Signature Pizzas' },
  { key: 'DRINK', label: 'Drinks' },
];
const activeCategory = ref<'ALL' | MenuCategory>('ALL');
// Add-ons are not sold on their own: they are ticked in the pizza options window.
const addOnItems = computed(() => menu.items.filter((m) => m.category === 'ADD_ON'));
const search = ref('');
const visibleMenu = computed(() =>
  menu.items.filter(
    (m) => m.category !== 'ADD_ON' && (activeCategory.value === 'ALL' || m.category === activeCategory.value) && matchesQuery(search.value, m.name, m.description),
  ),
);

const methods: Array<{ key: PaymentMethod; label: string }> = [
  { key: 'CASH', label: 'Cash' },
  { key: 'PROMPTPAY', label: 'PromptPay' },
  { key: 'CARD', label: 'Card' },
  { key: 'DELIVERY', label: 'Delivery' },
];

// --- clock (Asia/Bangkok) ---
const clock = ref(bangkokClock());
let clockTimer: number | undefined;

// --- toast ---
const toast = ref<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);
let toastTimer: number | undefined;
function showToast(kind: 'success' | 'warning' | 'error', text: string, ms = 3500) {
  toast.value = { kind, text };
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.value = null), ms);
}
// --- sizes / Half & Half options window ---
const optionsFor = ref<MenuItem | null>(null);
// Flavours that can go on a Half & Half: every sized signature pizza (not Half & Half itself).
const halfHalfFlavours = computed(() => menu.items.filter((m) => m.category === 'SIGNATURE_PIZZA' && !m.isHalfHalf && m.sizes.length > 0));

function pick(m: MenuItem) {
  if (m.isHalfHalf) {
    if (!m.sizes.some((s) => HALF_HALF_SIZES.includes(s.size)) || halfHalfFlavours.value.length < 2) {
      showToast('error', 'Half & Half is not set up yet: add sizes in Menu & Stock and make sure at least two pizzas have sizes.', 6000);
      return;
    }
    optionsFor.value = m;
  } else if (m.sizes.length > 1 || (m.category === 'SIGNATURE_PIZZA' && addOnItems.value.length > 0)) {
    optionsFor.value = m; // choose size and/or add-ons
  } else if (m.sizes.length === 1) {
    cart.add(m, { size: m.sizes[0].size, price: m.sizes[0].price });
  } else {
    cart.add(m);
  }
}
function onOptions(o: LineOptions) {
  if (optionsFor.value) cart.add(optionsFor.value, o);
  optionsFor.value = null;
}

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

// --- cash calculator: opened for cash that is paid now (Pay Now) or when a Pay Later order is settled ---
const cashFor = ref<{ total: number; title: string; confirmLabel: string; done: (change: number) => Promise<void> } | null>(null);
const changeNote = (change: number) => (change > 0 ? ` · Change ${formatTHBLong(change)}` : '');

// Delivery needs to know which platform the order came from.
const platformGroup = ref<HTMLElement | null>(null);
// On a short screen the cart scrolls: bring the platform buttons into view as soon as Delivery is tapped.
watch(() => cart.paymentMethod, async (m) => {
  if (m !== 'DELIVERY') return;
  await nextTick();
  platformGroup.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
const needsPlatform = computed(() => cart.paymentMethod === 'DELIVERY' && !cart.deliveryPlatform);
// A Delivery order is charged what the delivery app shows, so the cashier must type that price (and may add the app's order code).
const needsAppPrice = computed(() => cart.paymentMethod === 'DELIVERY' && cart.appTotal === null);
const badRef = computed(() => !validOrderRef(cart.deliveryRef));
const deliveryIncomplete = computed(() => needsPlatform.value || needsAppPrice.value || (cart.paymentMethod === 'DELIVERY' && badRef.value));
const deliveryHint = computed(() =>
  needsPlatform.value ? 'Choose where this order came from.' : needsAppPrice.value ? 'Type the order price shown in the delivery app.' : badRef.value ? 'The app order code can only use letters, numbers and - _ #.' : '',
);
// Remarks for the kitchen: which cart line has its note box open.
const noteOpen = ref<Record<string, boolean>>({});

function startSend() {
  if (!cart.lines.length || cart.submitting || deliveryIncomplete.value || goneLines.value.size) return;
  if (cart.payNow && cart.paymentMethod === 'CASH') {
    cashFor.value = { total: cart.total, title: 'Take cash', confirmLabel: 'Received · Send to Kitchen', done: (change) => sendToKitchen(change) };
  } else {
    void sendToKitchen();
  }
}
function onCash(result: { received: number; change: number }) {
  const job = cashFor.value;
  cashFor.value = null;
  if (job) void job.done(result.change);
}

// Nothing in the cart is made in the kitchen (e.g. only water): the order starts as READY, no kitchen ticket.
const counterOnly = computed(() => cart.lines.length > 0 && cart.lines.every((l) => !l.menu.needsKitchen));

async function sendToKitchen(change = 0) {
  if (!cart.lines.length || cart.submitting) return;
  try {
    const { order, stockWarnings } = await cart.submit();
    if (stockWarnings.length) {
      const names = stockWarnings.map((w) => w.ingredientName).join(', ');
      showToast('warning', `${order.orderNumber} sent. Stock records short on: ${names}${changeNote(change)}`, 8000);
    } else {
      showToast('success', `${order.orderNumber} ${order.needsKitchen ? 'sent to Kitchen Display' : 'is Ready (no kitchen needed)'}${changeNote(change)}`, change > 0 ? 8000 : 3500);
    }
  } catch (e) {
    showToast('error', errorText(e), 5000);
  }
}

// --- active orders drawer ---
const drawerOpen = ref(false);
useScrollLockWhile(drawerOpen);
const payMethodFor = ref<Record<string, PaymentMethod>>({});
const busyOrder = ref<string | null>(null);

async function run(order: Order, fn: () => Promise<void>) {
  busyOrder.value = order.id;
  try {
    await fn();
  } catch (e) {
    showToast('error', errorText(e), 5000);
  } finally {
    busyOrder.value = null;
  }
}
const paidWith = (o: Order) => payMethodFor.value[o.id] ?? o.paymentMethod;
// Platform for an unpaid order settled as Delivery: what the cashier picked here, else what the order already has.
const platformFor = ref<Record<string, string>>({});
const platformOf = (o: Order) => platformFor.value[o.id] ?? o.deliveryPlatform;
// Price from the delivery app and its order code for an unpaid order settled as Delivery (prefilled when it was made as Delivery).
const appTotalFor = ref<Record<string, string>>({});
const appRefFor = ref<Record<string, string>>({});
const appTotalText = (o: Order) => appTotalFor.value[o.id] ?? (o.paymentMethod === 'DELIVERY' ? String(o.totalAmount) : '');
const appRefText = (o: Order) => appRefFor.value[o.id] ?? o.externalOrderRef ?? '';
const cannotSettle = (o: Order) =>
  paidWith(o) === 'DELIVERY' && (!platformOf(o) || parseAppPrice(appTotalText(o)) === null || !validOrderRef(appRefText(o)));
const settleLabel = (o: Order) => (!platformOf(o) && paidWith(o) === 'DELIVERY' ? 'Choose the delivery platform' : cannotSettle(o) ? 'Enter the app price' : 'Mark paid');
const pay = (o: Order, change = 0) =>
  run(o, async () => {
    await orders.pay(o.id, paidWith(o), platformOf(o), { total: parseAppPrice(appTotalText(o)), ref: appRefText(o) });
    if (change > 0) showToast('success', `${o.orderNumber} paid${changeNote(change)}`, 8000);
  });
// Cash settles through the calculator; other methods are marked paid straight away.
function settle(o: Order) {
  if (cannotSettle(o)) return;
  if (paidWith(o) === 'CASH') {
    cashFor.value = { total: o.subtotal, title: `Take cash · ${o.orderNumber}`, confirmLabel: 'Received · Mark paid', done: (change) => pay(o, change) };
  } else {
    void pay(o);
  }
}
const handOver = (o: Order) => run(o, () => orders.complete(o.id));

// --- orders the kitchen rejected: the cashier confirms (cancels) them or sends them back ---
const pendingRejects = computed(() => orders.byAge.filter((o) => o.orderStatus === 'REJECT_PENDING'));
const reviewingId = ref<string | null>(null);
const reviewing = computed(() => pendingRejects.value.find((o) => o.id === reviewingId.value) ?? null);
const reviewBusy = ref(false);
const reviewError = ref('');
function openReview(o: Order) {
  reviewError.value = '';
  reviewingId.value = o.id;
}
async function reviewAction(o: Order, fn: () => Promise<void>, done: string) {
  reviewBusy.value = true;
  reviewError.value = '';
  try {
    await fn();
    reviewingId.value = null;
    showToast('success', done, 5000);
  } catch (e) {
    reviewError.value = errorText(e);
    if (e instanceof ApiError && e.status === 409) await orders.load().catch(() => undefined);
  } finally {
    reviewBusy.value = false;
  }
}
const confirmRejection = (o: Order, resolution: string, note: string) =>
  reviewAction(o, () => orders.confirmReject(o.id, resolution, note), `${o.orderNumber} cancelled. Stock returned${o.paymentStatus === 'PAID' ? ` · refund ${formatTHBLong(o.totalAmount)} if not done yet` : ''}`);
const sendBackRejection = (o: Order) => reviewAction(o, () => orders.returnToKitchen(o.id), `${o.orderNumber} sent back to the kitchen`);
// A new rejection pops up as a message and sounds an alarm; the red bar under the header stays until every one is handled.
const rejectAlarm = useRejectAlarm();
watch(
  () => pendingRejects.value.map((o) => o.id),
  (now, before) => {
    const fresh = pendingRejects.value.filter((o) => !(before ?? []).includes(o.id));
    if (fresh.length) {
      showToast('error', `${fresh[0].orderNumber} was rejected by the kitchen: ${fresh[0].rejectReasons.map(reasonLabel).join(', ')}`, 10000);
      rejectAlarm.sound();
    }
  },
);
// Until the cashier opens the review window the alarm repeats every 30 seconds, so a rejection is not missed mid-sale.
let alarmTimer: number | undefined;
const alarmRepeating = computed(() => pendingRejects.value.length > 0 && !reviewing.value);
watch(
  alarmRepeating,
  (on) => {
    window.clearInterval(alarmTimer);
    if (on) alarmTimer = window.setInterval(() => rejectAlarm.sound(), 30_000);
  },
  { immediate: true },
);
let stopArm: () => void = () => undefined;

const statusLabel = (o: Order) =>
  o.orderStatus === 'PREPARING' ? 'In oven' : o.orderStatus === 'COMPLETED' ? 'Handed over' : o.orderStatus === 'REJECT_PENDING' ? 'Rejected' : o.orderStatus.toLowerCase();
const statusTone = (o: Order) => (o.orderStatus === 'READY' ? 'success' : o.orderStatus === 'NEW' ? 'warning' : o.orderStatus === 'REJECT_PENDING' ? 'danger' : 'neutral');

async function signOut() {
  if (cart.lines.length && !window.confirm('Sign out? The items in the current cart have not been sent and will be cleared.')) return;
  await signOutAndLeave(router);
}

// --- menu refresh: the menu is fetched when the page opens, so edits made in Menu & Stock show up here after a refresh ---
const refreshingMenu = ref(false);
const MENU_AUTO_REFRESH_MS = 5 * 60_000;
async function refreshMenu(manual: boolean) {
  if (refreshingMenu.value) return;
  refreshingMenu.value = true;
  try {
    const { added, removed, changed } = await menu.refresh();
    const priced = cart.reprice(menu.items);
    const parts = [added && `${added} new`, removed && `${removed} removed`, changed && `${changed} changed`].filter(Boolean);
    if (parts.length || priced) showToast('warning', `Menu updated: ${parts.join(', ') || 'prices changed'}. Check the items in the cart.`, 6000);
    else if (manual) showToast('success', 'Menu is up to date', 2500);
  } catch (e) {
    if (manual) showToast('error', errorText(e), 5000);
  } finally {
    refreshingMenu.value = false;
  }
}
// Cart lines whose item, size, flavour or add-on is no longer on the menu (switched off or deleted since it was added).
const goneLines = computed(() => cart.unavailableKeys(menu.items));
let menuTimer: number | undefined;
const onMenuVisible = () => {
  // A tablet that slept or sat in another app: refresh when it comes back, unless it was fetched a moment ago.
  if (!document.hidden && Date.now() - menu.loadedAt > 30_000) void refreshMenu(false);
};

onMounted(async () => {
  menuTimer = window.setInterval(() => {
    if (!document.hidden) void refreshMenu(false);
  }, MENU_AUTO_REFRESH_MS);
  document.addEventListener('visibilitychange', onMenuVisible);
  stopArm = rejectAlarm.arm();
  clockTimer = window.setInterval(() => (clock.value = bangkokClock()), 15_000);
  await Promise.all([menu.load(), orders.load()]).catch((e) => showToast('error', errorText(e), 6000));
  orders.connect();
});
onBeforeUnmount(() => {
  window.clearInterval(menuTimer);
  document.removeEventListener('visibilitychange', onMenuVisible);
  stopArm();
  window.clearInterval(alarmTimer);
  window.clearInterval(clockTimer);
  window.clearTimeout(toastTimer);
  orders.disconnect();
});
</script>

<template>
  <!-- Managers and owners keep a slim navigation rail on the left (a cashier gets none); the POS itself is the rest of the width. -->
  <div class="md:flex">
  <NavRail />
  <!-- On iPad-sized screens the page itself never scrolls: the header stays put, the menu scrolls on its own and the cart keeps its pay button in view. dvh = the visible height even with the browser toolbar showing. -->
  <div class="min-h-screen md:min-h-0 md:h-dvh md:overflow-hidden flex flex-col flex-1 min-w-0">
    <!-- Header -->
    <header class="sticky top-0 z-30 bg-dark-surface-container-lowest border-b border-dark-outline-variant px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-md">
      <div class="flex items-center gap-gutter-md">
        <BrandLogo />
        <span class="hidden sm:inline-block h-6 w-px bg-dark-outline-variant" aria-hidden="true"></span>
        <span class="hidden sm:inline-block font-label text-label-md text-brand-yellow uppercase tracking-wider">POS Counter</span>
      </div>
      <div class="flex items-center gap-gutter-sm">
        <button
          type="button"
          class="min-h-[48px] px-gutter-md rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center gap-gutter-xs font-label text-label-md"
          @click="drawerOpen = true"
        >
          <span class="material-symbols-outlined text-brand-yellow" aria-hidden="true">receipt_long</span>
          Orders
          <span class="px-gutter-sm rounded-full bg-brand-yellow text-on-brand-yellow tabular-nums">{{ orders.orders.length }}</span>
        </button>
        <div class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface-container border border-dark-outline-variant flex items-center gap-gutter-sm">
          <span class="material-symbols-outlined text-brand-yellow" aria-hidden="true">person</span>
          <span class="font-label text-label-md">{{ auth.user?.displayName }}</span>
        </div>
        <div class="hidden md:flex min-h-[48px] px-gutter-md rounded-full bg-dark-surface-container border border-dark-outline-variant items-center gap-gutter-xs" :title="orders.connected ? 'Live' : 'Reconnecting…'">
          <span class="w-2 h-2 rounded-full" :class="orders.connected ? 'bg-success' : 'bg-warning'" aria-hidden="true"></span>
          <span class="font-label text-label-sm tabular-nums">{{ clock }} BKK</span>
        </div>
        <button type="button" :disabled="refreshingMenu" aria-label="Refresh menu" title="Load the latest menu (after changes in Menu & Stock)" class="min-h-[48px] min-w-[48px] px-gutter-md rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center gap-gutter-xs disabled:opacity-60" @click="refreshMenu(true)">
          <span class="material-symbols-outlined" :class="refreshingMenu ? 'animate-spin' : ''" aria-hidden="true">refresh</span>
          <span class="hidden xl:inline font-label text-label-md">Refresh menu</span>
        </button>
        <button type="button" class="min-h-[48px] min-w-[48px] px-gutter-md rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center gap-gutter-xs font-label text-label-md" aria-label="Sign out" @click="signOut">
          <span class="material-symbols-outlined" aria-hidden="true">logout</span>
          <span class="hidden lg:inline">Sign out</span>
        </button>
      </div>
    </header>

    <!-- Orders the kitchen rejected wait here for the cashier until every one is confirmed or sent back. -->
    <div v-if="pendingRejects.length" class="bg-danger text-on-danger px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-md" role="alert">
      <span class="font-label text-label-md"><span class="material-symbols-outlined align-middle mr-gutter-xs" aria-hidden="true">block</span>{{ pendingRejects.length === 1 ? `${pendingRejects[0].orderNumber} was rejected by the kitchen` : `${pendingRejects.length} orders were rejected by the kitchen` }}<span v-if="rejectAlarm.locked.value" class="ml-gutter-sm font-body text-body-sm opacity-80">(tap anywhere to turn the alarm sound on)</span></span>
      <button type="button" class="min-h-[44px] px-gutter-lg rounded-full bg-on-danger text-danger font-label text-label-md" @click="openReview(pendingRejects[0])">Review</button>
    </div>

    <main class="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[65fr_35fr] md:grid-rows-[minmax(0,1fr)] items-stretch">
      <!-- Menu -->
      <section aria-label="Menu Catalog" class="p-gutter-lg bg-dark-surface flex flex-col gap-gutter-lg md:border-r border-dark-outline-variant md:min-h-0 md:overflow-y-auto overscroll-contain">
        <div class="flex flex-wrap items-center gap-gutter-sm" role="tablist" aria-label="Menu Categories">
          <button
            v-for="c in categories"
            :key="c.key"
            type="button"
            role="tab"
            :aria-selected="activeCategory === c.key"
            class="min-h-[48px] px-gutter-lg rounded-full font-label text-label-lg transition-colors"
            :class="activeCategory === c.key
              ? 'bg-brand-yellow text-on-brand-yellow'
              : 'bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow'"
            @click="activeCategory = c.key"
          >
            {{ c.label }}
          </button>
        </div>

        <SearchBox v-model="search" placeholder="Search menu…" label="Search menu" large />
        <p v-if="menu.loading && !menu.items.length" class="text-dark-on-surface-variant">Loading menu…</p>
        <p v-else-if="!visibleMenu.length" class="text-dark-on-surface-variant text-center py-gutter-xl">{{ search ? `No menu item matches “${search}”.` : 'Nothing in this category.' }}</p>
        <div class="grid grid-cols-2 gap-gutter-md">
          <MenuCard v-for="m in visibleMenu" :key="m.id" :menu="m" @add="pick" />
        </div>
      </section>

      <!-- Cart -->
      <aside aria-label="Current Order Cart" class="bg-dark-surface-container-low p-gutter-lg flex flex-col justify-between gap-gutter-md md:min-h-0 md:overflow-hidden overscroll-contain">
        <!-- Scrolls on a short screen; the send button below it never moves -->
        <div class="flex flex-col justify-between gap-gutter-md flex-1 min-h-0 md:overflow-y-auto overscroll-contain">
        <div class="flex flex-col gap-gutter-md min-h-[220px] flex-1">
          <div class="flex items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-dark-outline-variant shrink-0">
            <div class="flex flex-col">
              <span class="font-label text-label-sm text-brand-yellow uppercase">Current order</span>
              <h2 class="font-headline text-headline-md uppercase">New order</h2>
            </div>
            <span class="px-gutter-sm py-gutter-xs rounded-full bg-dark-surface-container-high border border-dark-outline-variant font-label text-label-sm tabular-nums">
              {{ cart.itemCount }} {{ cart.itemCount === 1 ? 'Item' : 'Items' }}
            </span>
          </div>

          <p v-if="!cart.lines.length" class="text-dark-on-surface-variant font-body text-body-md">Tap a menu card to start an order.</p>
          <div class="flex flex-col gap-gutter-sm overflow-y-auto min-h-0 flex-1">
            <div
              v-for="l in cart.lines"
              :key="l.key"
              class="p-gutter-sm rounded-lg bg-dark-surface-container border flex flex-col gap-gutter-xs"
              :class="goneLines.has(l.key) ? 'border-danger' : 'border-dark-outline-variant'"
            >
              <p v-if="goneLines.has(l.key)" class="font-label text-label-sm text-danger" role="alert">No longer on the menu: remove this line.</p>
              <!-- Row 1: the whole name, details, add-ons and note (full width, may wrap) -->
              <div class="flex flex-col min-w-0">
                <span class="font-label text-label-lg break-words">{{ l.label }}</span>
                <span v-if="l.detail" class="font-body text-body-sm text-dark-on-surface-variant break-words">{{ l.detail }}</span>
                <span v-for="n in l.addOnNames" :key="n" class="font-body text-body-sm text-brand-yellow break-words">+ {{ n }}</span>
                <span v-if="l.note && !noteOpen[l.key]" class="font-body text-body-sm text-warning break-words">Note: {{ l.note }}</span>
              </div>
              <!-- Row 2: price on the left, note and quantity buttons on the right -->
              <div class="flex flex-wrap items-center justify-between gap-x-gutter-sm gap-y-gutter-xs">
                <span class="font-body text-body-md text-brand-yellow tabular-nums">{{ formatTHBLong(l.unitPrice * l.quantity) }}</span>
                <div class="flex items-center gap-gutter-xs ml-auto">
                  <button
                    type="button"
                    :aria-label="l.note ? 'Edit note' : 'Add note'"
                    :aria-expanded="!!noteOpen[l.key]"
                    class="w-12 h-12 rounded-full border flex items-center justify-center"
                    :class="l.note || noteOpen[l.key] ? 'border-warning text-warning' : 'bg-dark-surface-container-high border-dark-outline-variant hover:border-brand-yellow'"
                    @click="noteOpen[l.key] = !noteOpen[l.key]"
                  >
                    <span class="material-symbols-outlined" aria-hidden="true">edit_note</span>
                  </button>
                  <button type="button" aria-label="Decrease quantity" class="w-12 h-12 rounded-full bg-dark-surface-container-high border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="cart.change(l.key, -1)">
                    <span class="material-symbols-outlined" aria-hidden="true">remove</span>
                  </button>
                  <span class="w-6 text-center font-title text-title-md tabular-nums">{{ l.quantity }}</span>
                  <button type="button" aria-label="Increase quantity" class="w-12 h-12 rounded-full bg-dark-surface-container-high border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="cart.change(l.key, 1)">
                    <span class="material-symbols-outlined" aria-hidden="true">add</span>
                  </button>
                </div>
              </div>
              <input
                v-if="noteOpen[l.key]"
                :value="l.note"
                type="text"
                maxlength="200"
                enterkeyhint="done"
                autocomplete="off"
                :aria-label="`Note for ${l.label}`"
                placeholder="Note for the kitchen, e.g. less cheese"
                class="w-full min-h-[44px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow font-body text-body-md"
                @input="cart.setNote(l.key, ($event.target as HTMLInputElement).value)"
                @keydown.enter.prevent="noteOpen[l.key] = false"
              />
            </div>
          </div>
        </div>

        <div class="flex flex-col gap-gutter-sm pt-gutter-md border-t border-dark-outline-variant shrink-0">
          <div class="flex flex-col gap-gutter-xs">
            <div class="flex items-center justify-between">
              <span class="font-title text-title-lg">Total</span>
              <span class="font-headline text-headline-lg text-brand-yellow tabular-nums">{{ formatTHBLong(cart.chargeTotal) }}</span>
            </div>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Payment status</span>
            <div class="grid grid-cols-2 gap-gutter-sm p-gutter-xs rounded-full bg-dark-surface-container border border-dark-outline-variant">
              <button type="button" class="min-h-[48px] rounded-full font-label text-label-lg transition-colors" :class="cart.payNow ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant hover:text-dark-on-surface'" @click="cart.payNow = true">Pay Now</button>
              <button type="button" class="min-h-[48px] rounded-full font-label text-label-lg transition-colors" :class="!cart.payNow ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant hover:text-dark-on-surface'" @click="cart.payNow = false">Pay Later</button>
            </div>
          </div>

          <div class="flex flex-col gap-gutter-xs">
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Payment method</span>
            <div class="grid grid-cols-2 gap-gutter-sm">
              <button
                v-for="m in methods"
                :key="m.key"
                type="button"
                class="min-h-[48px] px-gutter-sm rounded-full bg-dark-surface-container border font-label text-label-md transition-colors"
                :class="cart.paymentMethod === m.key ? 'border-brand-yellow text-brand-yellow' : 'border-dark-outline-variant hover:border-brand-yellow'"
                @click="cart.paymentMethod = m.key"
              >
                {{ m.label }}
              </button>
            </div>
            <div v-if="cart.paymentMethod === 'DELIVERY'" ref="platformGroup" class="flex flex-col gap-gutter-xs" role="group" aria-label="Delivery platform">
              <div class="grid grid-cols-3 gap-gutter-xs">
                <button
                  v-for="p in DELIVERY_PLATFORMS"
                  :key="p.code"
                  type="button"
                  :aria-pressed="cart.deliveryPlatform === p.code"
                  class="min-h-[44px] px-gutter-xs rounded-full bg-dark-surface-container border font-label text-label-md transition-colors"
                  :class="cart.deliveryPlatform === p.code ? 'border-brand-yellow text-brand-yellow' : needsPlatform ? 'border-warning hover:border-brand-yellow' : 'border-dark-outline-variant hover:border-brand-yellow'"
                  @click="cart.deliveryPlatform = p.code"
                >
                  {{ p.label }}
                </button>
              </div>
              <div class="grid grid-cols-2 items-end gap-gutter-xs">
                <label class="flex flex-col justify-end gap-[2px] font-label text-label-sm text-dark-on-surface-variant uppercase">App price (THB)
                  <input v-model="cart.deliveryTotal" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 389" aria-required="true" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface-container border font-title text-title-md tabular-nums normal-case text-dark-on-surface" :class="needsAppPrice ? 'border-warning' : 'border-dark-outline-variant'" />
                </label>
                <label class="flex flex-col justify-end gap-[2px] font-label text-label-sm text-dark-on-surface-variant uppercase">App order code
                  <input v-model="cart.deliveryRef" type="text" maxlength="40" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="e.g. GF-4821" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface-container border font-title text-title-md normal-case text-dark-on-surface" :class="badRef ? 'border-danger' : 'border-dark-outline-variant'" />
                </label>
              </div>
              <p v-if="deliveryHint" class="font-body text-body-sm text-warning">Delivery: {{ deliveryHint }}</p>
            </div>
          </div>

        </div>
      </div>

        <!-- Pinned under the scrolling cart: the result message and the send button are always in view -->
        <div class="shrink-0 pt-gutter-sm border-t border-dark-outline-variant flex flex-col gap-gutter-sm">
          <div
            v-if="toast"
            role="status"
            class="p-gutter-sm rounded-lg flex items-center justify-center gap-gutter-xs text-center font-label text-label-md"
            :class="{ 'bg-success text-on-success': toast.kind === 'success', 'bg-warning text-on-warning': toast.kind === 'warning', 'bg-danger text-on-danger': toast.kind === 'error' }"
          >
            <span class="material-symbols-outlined" aria-hidden="true">{{ toast.kind === 'success' ? 'check_circle' : 'warning' }}</span>
            {{ toast.text }}
          </div>
          <p v-if="counterOnly" class="font-body text-body-sm text-dark-on-surface-variant text-center">Nothing here is made in the kitchen. The order goes straight to Ready: hand it over from Active orders.</p>
          <button
            type="button"
            :disabled="!cart.lines.length || cart.submitting || deliveryIncomplete || goneLines.size > 0"
            class="w-full min-h-[56px] px-gutter-lg rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition disabled:opacity-40 disabled:active:scale-100 flex items-center justify-center gap-gutter-sm"
            @click="startSend"
          >
            <span class="material-symbols-outlined" aria-hidden="true">skillet</span>
            {{ cart.submitting ? 'Sending…' : counterOnly ? 'Place Order (no kitchen)' : 'Send Order to Kitchen' }}
          </button>
        </div>
      </aside>
    </main>

    <CashModal v-if="cashFor" :total="cashFor.total" :title="cashFor.title" :confirm-label="cashFor.confirmLabel" @close="cashFor = null" @confirm="onCash" />

    <PizzaOptionsModal v-if="optionsFor" :menu="optionsFor" :pizzas="halfHalfFlavours" :add-ons="addOnItems" @close="optionsFor = null" @confirm="onOptions" />

    <!-- Active orders drawer -->
    <RejectReviewModal
      v-if="reviewing"
      :order="reviewing"
      :busy="reviewBusy"
      :error="reviewError"
      @close="reviewingId = null"
      @confirm="(resolution: string, note: string) => confirmRejection(reviewing!, resolution, note)"
      @send-back="sendBackRejection(reviewing!)"
    />
    <div v-if="drawerOpen" class="fixed inset-0 z-40 flex justify-end">
      <div class="absolute inset-0 bg-black/60 touch-none" @click="drawerOpen = false"></div>
      <section aria-label="Active Orders" class="relative w-full max-w-[460px] h-full bg-dark-surface-container-low border-l border-dark-outline-variant flex flex-col">
        <div class="p-gutter-lg flex items-center justify-between border-b border-dark-outline-variant">
          <div class="flex flex-col">
            <span class="font-label text-label-sm text-brand-yellow uppercase">Current shift</span>
            <h2 class="font-headline text-headline-md uppercase">Active orders</h2>
          </div>
          <button type="button" aria-label="Close" class="w-12 h-12 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="drawerOpen = false">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-gutter-lg flex flex-col gap-gutter-md">
          <p v-if="!orders.byAge.length" class="text-dark-on-surface-variant">No active orders.</p>
          <article v-for="o in orders.byAge" :key="o.id" class="p-gutter-md rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm">
            <div class="flex items-center justify-between gap-gutter-sm">
              <span class="font-headline text-headline-md tabular-nums">#{{ o.orderNumber }}</span>
              <div class="flex gap-gutter-xs">
                <StatusBadge :tone="statusTone(o)">{{ statusLabel(o) }}</StatusBadge>
                <StatusBadge :tone="o.paymentStatus === 'PAID' ? 'success' : 'warning'">{{ o.paymentStatus }}</StatusBadge>
              </div>
            </div>
            <ul class="text-body-md text-dark-on-surface-variant">
              <li v-for="g in groupOrderItems(o.items)" :key="g.item.id">
                {{ g.item.quantity }}× {{ g.item.name }}
                <span v-for="a in g.addOns" :key="a.id" class="block pl-gutter-md text-brand-yellow">+ {{ a.name }}</span>
                <span v-if="g.item.note" class="block pl-gutter-md text-warning break-words">Note: {{ g.item.note }}</span>
              </li>
            </ul>
            <div class="flex items-center justify-between border-t border-dark-outline-variant pt-gutter-sm">
              <span class="text-dark-on-surface-variant font-label text-label-md uppercase">{{ methodLabel(o.paymentMethod, o.deliveryPlatform) }}<template v-if="o.externalOrderRef"> · {{ o.externalOrderRef }}</template></span>
              <span class="font-title text-title-lg text-brand-yellow tabular-nums">{{ formatTHB(o.totalAmount) }}</span>
            </div>

            <div v-if="o.orderStatus === 'REJECT_PENDING'" class="p-gutter-sm rounded-lg border border-danger flex flex-col gap-gutter-sm">
              <span class="font-body text-body-md">{{ o.rejectReasons.map(reasonLabel).join(', ') }}<template v-if="o.rejectNote"> · “{{ o.rejectNote }}”</template></span>
              <button type="button" class="min-h-[48px] rounded-full bg-danger text-on-danger font-label text-label-lg" @click="drawerOpen = false; openReview(o)">Review rejection</button>
            </div>
            <template v-else-if="o.paymentStatus === 'UNPAID'">
              <div class="grid grid-cols-4 gap-gutter-xs">
                <button
                  v-for="m in methods"
                  :key="m.key"
                  type="button"
                  class="min-h-[48px] rounded-full bg-dark-surface border font-label text-label-sm"
                  :class="(payMethodFor[o.id] ?? o.paymentMethod) === m.key ? 'border-brand-yellow text-brand-yellow' : 'border-dark-outline-variant'"
                  @click="payMethodFor[o.id] = m.key"
                >
                  {{ m.label }}
                </button>
              </div>
              <div v-if="paidWith(o) === 'DELIVERY'" class="grid grid-cols-3 gap-gutter-xs" role="group" aria-label="Delivery platform">
                <button
                  v-for="p in DELIVERY_PLATFORMS"
                  :key="p.code"
                  type="button"
                  :aria-pressed="platformOf(o) === p.code"
                  class="min-h-[44px] rounded-full bg-dark-surface border font-label text-label-sm"
                  :class="platformOf(o) === p.code ? 'border-brand-yellow text-brand-yellow' : 'border-dark-outline-variant'"
                  @click="platformFor[o.id] = p.code"
                >
                  {{ p.label }}
                </button>
              </div>
              <div v-if="paidWith(o) === 'DELIVERY'" class="grid grid-cols-2 items-end gap-gutter-xs">
                <label class="flex flex-col justify-end gap-[2px] font-label text-label-sm text-dark-on-surface-variant uppercase">App price (THB)
                  <input :value="appTotalText(o)" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 389" class="min-h-[44px] px-gutter-md rounded-full bg-dark-surface border font-title text-title-md tabular-nums normal-case text-dark-on-surface" :class="parseAppPrice(appTotalText(o)) === null ? 'border-warning' : 'border-dark-outline-variant'" @input="appTotalFor[o.id] = ($event.target as HTMLInputElement).value" />
                </label>
                <label class="flex flex-col justify-end gap-[2px] font-label text-label-sm text-dark-on-surface-variant uppercase">App order code
                  <input :value="appRefText(o)" type="text" maxlength="40" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="e.g. GF-4821" class="min-h-[44px] px-gutter-md rounded-full bg-dark-surface border font-title text-title-md normal-case text-dark-on-surface" :class="validOrderRef(appRefText(o)) ? 'border-dark-outline-variant' : 'border-danger'" @input="appRefFor[o.id] = ($event.target as HTMLInputElement).value" />
                </label>
              </div>
              <button type="button" :disabled="busyOrder === o.id || cannotSettle(o)" class="min-h-[48px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg disabled:opacity-50" @click="settle(o)">
                {{ settleLabel(o) }}
              </button>
            </template>
            <button
              v-if="o.orderStatus === 'READY'"
              type="button"
              :disabled="busyOrder === o.id"
              class="min-h-[48px] rounded-full bg-success text-on-success font-label text-label-lg disabled:opacity-50"
              @click="handOver(o)"
            >
              Handed to customer
            </button>
          </article>
        </div>
      </section>
    </div>
  </div>
  </div>
</template>
