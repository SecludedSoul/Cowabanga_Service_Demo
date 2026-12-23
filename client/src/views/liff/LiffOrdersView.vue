<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import LiffShell from '@/components/liff/LiffShell.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import RejectOrderModal from '@/components/RejectOrderModal.vue';
import { reasonLabel } from '@/lib/rejectReasons';
import { ApiError } from '@/lib/api';
import { groupOrderItems } from '@/lib/orderItems';
import { bangkokClock, elapsed } from '@/lib/format';
import { platformLabel } from '@/lib/deliveryPlatforms';
import type { Order } from '@/lib/types';
import { REMIND_EVERY_MS, useOrderAlerts } from '@/lib/orderAlerts';
import { useOrdersStore } from '@/stores/orders';

const orders = useOrdersStore();
const alerts = useOrderAlerts();
let stopResume: () => void = () => undefined;

// One ticking clock drives every elapsed timer on the screen.
const now = ref(Date.now());
let tick: number | undefined;

const error = ref('');
const busy = ref<string | null>(null);
// Handed-over orders that still await payment belong to the cashier, not the kitchen.
// Orders with nothing to cook (e.g. only water) never show here: they start as READY at the counter.
const active = computed(() => orders.byAge.filter((o) => o.orderStatus !== 'COMPLETED' && o.needsKitchen));
// Queue number = place in the work line, oldest first (the newest order sits at the bottom). Ready orders are done, so they get none.
const queue = computed(() => {
  const map = new Map<string, number>();
  let n = 0;
  for (const o of active.value) if (o.orderStatus === 'NEW' || o.orderStatus === 'PREPARING') map.set(o.id, ++n);
  return map;
});
const kitchenItems = (o: Order) => groupOrderItems(o.items.filter((i) => i.needsKitchen));

async function run(order: Order, fn: () => Promise<void>) {
  busy.value = order.id;
  error.value = '';
  try {
    await fn();
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
    // The order may have been moved by someone else; resync.
    await orders.load().catch(() => undefined);
  } finally {
    busy.value = null;
  }
}
// --- reject: the whole order, with reasons and an "are you sure" step; the cashier then confirms or sends it back ---
const rejecting = ref<Order | null>(null);
const rejectError = ref('');
async function submitReject(reasons: string[], note: string) {
  const o = rejecting.value;
  if (!o) return;
  busy.value = o.id;
  rejectError.value = '';
  try {
    await orders.reject(o.id, reasons, note);
    rejecting.value = null;
  } catch (e) {
    rejectError.value = e instanceof ApiError ? e.message : 'Could not reach the server';
    if (e instanceof ApiError && e.status === 409) await orders.load().catch(() => undefined);
  } finally {
    busy.value = null;
  }
}
const canReject = (o: Order) => o.orderStatus === 'NEW' || o.orderStatus === 'PREPARING';

const accept = (o: Order) => run(o, () => orders.accept(o.id));
const ready = (o: Order) => run(o, () => orders.markReady(o.id));

async function refresh() {
  error.value = '';
  await orders.load().catch((e) => (error.value = e instanceof ApiError ? e.message : 'Could not reach the server'));
}

onMounted(async () => {
  tick = window.setInterval(() => {
    now.value = Date.now();
    // Orders nobody has accepted or rejected yet sound again (every 30 s) until someone acts on them, here or on another screen.
    alerts.remindWaiting(active.value.filter((o) => o.orderStatus === 'NEW'), now.value);
  }, 1000);
  stopResume = alerts.resume();
  await refresh();
  orders.connect(alerts.notify);
});
onBeforeUnmount(() => {
  stopResume();
  window.clearInterval(tick);
  orders.disconnect();
});
</script>

<template>
  <LiffShell :live="orders.connected" @user-switched="refresh">
    <div class="flex items-center justify-between gap-gutter-sm">
      <div class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-brand-yellow uppercase">Kitchen display</span>
        <h1 class="font-headline text-headline-lg-mobile uppercase">Active orders</h1>
      </div>
      <span class="px-gutter-sm py-gutter-xs rounded-full bg-dark-surface-container border border-dark-outline-variant font-label text-label-sm tabular-nums">
        {{ active.length }} Active
      </span>
    </div>

    <!-- New-order alerts: sound + notification. Needs one tap to switch on (browsers block sound before a tap). -->
    <div class="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-sm rounded-xl bg-dark-surface-container border" :class="alerts.status.value === 'locked' ? 'border-warning' : 'border-dark-outline-variant'">
      <div class="flex flex-1 min-w-[220px] items-center gap-gutter-sm">
        <span class="material-symbols-outlined shrink-0" :class="alerts.status.value === 'on' ? 'text-brand-yellow' : 'text-dark-on-surface-variant'" aria-hidden="true">{{ alerts.enabled.value ? 'notifications_active' : 'notifications_off' }}</span>
        <div class="flex flex-col min-w-0">
          <span class="font-title text-title-md">New-order alerts: {{ alerts.status.value === 'on' ? 'On' : alerts.status.value === 'locked' ? 'Tap to unlock sound' : 'Off' }}</span>
          <span class="font-body text-body-sm text-dark-on-surface-variant">
            <template v-if="alerts.status.value === 'off'">Sound and a pop-up when an order comes in. Keep this page open.</template>
            <template v-else-if="alerts.status.value === 'locked'">The browser paused sound after the reload. Tap anywhere or the button.</template>
            <template v-else-if="alerts.permission.value === 'unsupported'">Sound and banner on. This browser has no pop-up notifications.</template>
            <template v-else-if="alerts.permission.value === 'denied'">Sound and banner on. Pop-up notifications are blocked in browser settings.</template>
            <template v-else>Sound, banner and pop-up on. Keep this page open; the screen stays awake.</template>
          </span>
          <span v-if="alerts.status.value === 'on'" class="font-body text-body-sm text-dark-on-surface-variant">
            An order not accepted yet sounds again every {{ REMIND_EVERY_MS / 1000 }} s. Turn the phone's media volume up to the top.
          </span>
        </div>
      </div>
      <div class="flex items-center gap-gutter-xs ml-auto">
      <button
        v-if="alerts.status.value === 'on'"
        type="button"
        aria-label="Test sound"
        class="min-h-[48px] min-w-[48px] px-gutter-sm shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center gap-gutter-xs font-label text-label-md"
        @click="alerts.testSound()"
      >
        <span class="material-symbols-outlined" aria-hidden="true">volume_up</span>
        <span>Test sound</span>
      </button>
      <button
        type="button"
        class="min-h-[48px] px-gutter-lg shrink-0 rounded-full font-label text-label-md"
        :class="alerts.enabled.value && alerts.status.value === 'on' ? 'border border-dark-outline-variant hover:border-brand-yellow' : 'bg-brand-yellow text-on-brand-yellow'"
        @click="alerts.enabled.value && alerts.status.value === 'on' ? alerts.disable() : alerts.enable()"
      >
        {{ alerts.enabled.value && alerts.status.value === 'on' ? 'Turn off' : alerts.status.value === 'locked' ? 'Unlock' : 'Turn on' }}
      </button>
      </div>
    </div>

    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>
    <p v-if="!active.length" class="text-dark-on-surface-variant text-center py-gutter-xl">No active orders. New tickets appear here live.</p>

    <article
      v-for="o in active"
      :key="o.id"
      class="p-gutter-md rounded-xl bg-dark-surface-container border flex flex-col gap-gutter-md"
      :class="o.orderStatus === 'NEW' ? 'border-brand-yellow' : o.orderStatus === 'REJECT_PENDING' ? 'border-danger' : 'border-dark-outline-variant'"
    >
      <div class="flex items-center justify-between gap-gutter-sm">
        <div class="flex items-center gap-gutter-sm min-w-0">
          <span class="font-headline text-headline-lg-mobile tabular-nums" :class="o.orderStatus === 'NEW' ? 'text-brand-yellow' : ''">#{{ o.orderNumber }}</span>
          <StatusBadge v-if="o.orderStatus === 'NEW'" tone="warning">New</StatusBadge>
          <StatusBadge v-else-if="o.orderStatus === 'PREPARING'" tone="neutral"><span class="text-brand-yellow">In oven</span></StatusBadge>
          <StatusBadge v-else-if="o.orderStatus === 'REJECT_PENDING'" tone="danger">Rejected</StatusBadge>
          <StatusBadge v-else tone="success">Ready</StatusBadge>
        </div>
        <div class="flex items-center gap-gutter-xs shrink-0">
          <span class="material-symbols-outlined" :class="o.orderStatus === 'NEW' ? 'text-brand-yellow' : 'text-dark-on-surface-variant'" aria-hidden="true">timer</span>
          <span class="font-title text-title-md tabular-nums">{{ elapsed(o.createdAt, now) }}</span>
        </div>
      </div>

      <div class="-mt-gutter-xs flex items-center gap-gutter-sm font-label text-label-md tabular-nums">
        <span v-if="queue.get(o.id)" class="px-gutter-sm py-[2px] rounded-full bg-brand-yellow text-on-brand-yellow">Queue {{ queue.get(o.id) }}</span>
        <span class="text-dark-on-surface-variant">In at {{ bangkokClock(new Date(o.createdAt)) }}</span>
      </div>

      <!-- Extra items the customer of an earlier order asked for: make these only, the first order is on its own ticket -->
      <div v-if="o.billOrderNumber" class="-mt-gutter-xs flex items-center gap-gutter-xs font-label text-label-md text-brand-yellow">
        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">add_circle</span>
        Extra for #{{ o.billOrderNumber }}
      </div>

      <!-- Delivery: which app, and the order code from that app (so the rider's order can be matched) -->
      <div v-if="o.paymentMethod === 'DELIVERY'" class="-mt-gutter-xs flex flex-wrap items-center gap-gutter-sm font-label text-label-md">
        <span class="px-gutter-sm py-[2px] rounded-full border border-brand-yellow text-brand-yellow">Delivery · {{ platformLabel(o.deliveryPlatform) }}</span>
        <span v-if="o.externalOrderRef" class="px-gutter-sm py-[2px] rounded-full bg-dark-surface-container-high border border-dark-outline-variant font-title text-title-md tracking-wide select-all">{{ o.externalOrderRef }}</span>
      </div>

      <ul class="flex flex-col gap-gutter-xs border-y border-dark-outline-variant py-gutter-sm">
        <li v-for="g in kitchenItems(o)" :key="g.item.id" class="font-title text-title-md">
          {{ g.item.quantity }}× {{ g.item.name }}
          <span v-for="a in g.addOns" :key="a.id" class="block pl-gutter-md font-body text-body-md text-brand-yellow">+ {{ a.name }}</span>
          <span v-if="g.item.note" class="mt-gutter-xs px-gutter-sm py-gutter-xs rounded-lg bg-warning text-on-warning font-label text-label-md flex items-start gap-gutter-xs break-words">
            <span class="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">edit_note</span>{{ g.item.note }}
          </span>
        </li>
      </ul>

      <button
        v-if="o.orderStatus === 'NEW'"
        type="button"
        :disabled="busy === o.id"
        class="w-full min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition flex items-center justify-center gap-gutter-sm disabled:opacity-60"
        @click="accept(o)"
      >
        <span class="material-symbols-outlined" aria-hidden="true">local_fire_department</span>
        Accept Order
      </button>
      <button
        v-else-if="o.orderStatus === 'PREPARING'"
        type="button"
        :disabled="busy === o.id"
        class="w-full min-h-[52px] rounded-full bg-success text-on-success font-label text-label-lg active:scale-95 transition flex items-center justify-center gap-gutter-sm disabled:opacity-60"
        @click="ready(o)"
      >
        <span class="material-symbols-outlined" aria-hidden="true">check_circle</span>
        Mark Ready
      </button>
      <div v-else-if="o.orderStatus === 'REJECT_PENDING'" class="p-gutter-sm rounded-lg border border-danger flex flex-col gap-gutter-xs">
        <span class="font-label text-label-md text-danger uppercase">Waiting for the cashier to confirm</span>
        <span class="font-body text-body-md">{{ o.rejectReasons.map(reasonLabel).join(', ') }}<template v-if="o.rejectNote"> · “{{ o.rejectNote }}”</template></span>
        <span class="font-body text-body-sm text-dark-on-surface-variant">Rejected by {{ o.rejectedByName ?? 'kitchen' }}. Do not make it unless the cashier sends it back.</span>
      </div>
      <div v-else class="w-full min-h-[52px] rounded-full border border-success text-success font-label text-label-lg flex items-center justify-center gap-gutter-sm">
        <span class="material-symbols-outlined" aria-hidden="true">done_all</span>
        Ready for Pickup
      </div>
      <button v-if="canReject(o)" type="button" :disabled="busy === o.id" class="w-full min-h-[48px] rounded-full border border-danger text-danger font-label text-label-md active:scale-95 transition flex items-center justify-center gap-gutter-sm disabled:opacity-60" @click="rejectError = ''; rejecting = o">
        <span class="material-symbols-outlined" aria-hidden="true">block</span>
        Reject order
      </button>
    </article>
    <RejectOrderModal v-if="rejecting" :order="rejecting" :busy="busy === rejecting.id" :error="rejectError" @close="rejecting = null" @submit="submitReject" />
    <!-- Banner for the newest orders, above everything else -->
    <Teleport to="body">
      <div class="fixed top-gutter-md inset-x-gutter-md z-50 flex flex-col gap-gutter-sm pointer-events-none" aria-live="assertive">
        <div
          v-for="b in alerts.banners.value"
          :key="b.id"
          role="alert"
          class="pointer-events-auto mx-auto w-full max-w-md p-gutter-md rounded-xl bg-brand-yellow text-on-brand-yellow shadow-lg flex items-start justify-between gap-gutter-sm"
        >
          <div class="flex flex-col min-w-0">
            <span class="font-headline text-headline-md uppercase">{{ b.title }}</span>
            <span class="font-body text-body-md truncate">{{ b.body }}</span>
          </div>
          <button type="button" aria-label="Dismiss" class="w-12 h-12 shrink-0 rounded-full flex items-center justify-center hover:bg-black/10" @click="alerts.dismiss(b.id)">
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        </div>
      </div>
    </Teleport>
  </LiffShell>
</template>
