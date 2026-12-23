<script setup lang="ts">
import { computed, ref } from 'vue';
import CashModal from '@/components/CashModal.vue';
import { ApiError } from '@/lib/api';
import { formatTHB, formatTHBLong } from '@/lib/format';
import { groupOrderItems } from '@/lib/orderItems';
import { useScrollLock } from '@/lib/scrollLock';
import type { Order, OrderItem, SingleMethod } from '@/lib/types';
import { useOrdersStore } from '@/stores/orders';

/**
 * Split pay: people at one table pay for their own items. The cashier taps what this person had (with how many, e.g.
 * 2 of 4 waters), picks the method and takes the payment; a receipt for just those items prints. Repeat until nothing is
 * left: then the bill is paid. A pizza's add-ons are always paid with it. The server re-checks everything.
 */
const props = defineProps<{ members: Order[]; billNumber: string }>();
const emit = defineEmits<{ close: []; paid: [info: { text: string; billPaid: boolean }] }>();
useScrollLock();
const orders = useOrdersStore();

type CounterMethod = Exclude<SingleMethod, 'DELIVERY'>;
const METHODS: Array<{ key: CounterMethod; label: string }> = [
  { key: 'CASH', label: 'Cash' },
  { key: 'PROMPTPAY', label: 'PromptPay' },
  { key: 'CARD', label: 'Card' },
];
const NOT_PAYABLE = ['CANCELLED', 'REJECT_PENDING', 'REJECTED'];

interface Row {
  key: string;
  orderId: string;
  orderNumber: string;
  added: boolean;
  item: OrderItem;
  addOns: OrderItem[];
  left: number;
  /** price of one unit including its add-ons */
  unit: number;
}

const payable = computed(() => props.members.filter((o) => o.paymentStatus === 'UNPAID' && !NOT_PAYABLE.includes(o.orderStatus)));
const rows = computed<Row[]>(() =>
  payable.value.flatMap((o) =>
    groupOrderItems(o.items).map((g) => ({
      key: g.item.id,
      orderId: o.id,
      orderNumber: o.orderNumber,
      added: Boolean(o.billOrderId),
      item: g.item,
      addOns: g.addOns,
      left: g.item.quantity - g.item.paidQuantity,
      unit: (g.item.lineTotal + g.addOns.reduce((s, a) => s + a.lineTotal, 0)) / g.item.quantity,
    })),
  ),
);
const open = computed(() => rows.value.filter((r) => r.left > 0));
const done = computed(() => rows.value.filter((r) => r.left <= 0));

const pick = ref<Record<string, number>>({});
const picked = (r: Row) => Math.min(pick.value[r.key] ?? 0, r.left);
const step = (r: Row, d: number) => (pick.value[r.key] = Math.max(0, Math.min(r.left, picked(r) + d)));
const selectAllLeft = () => (pick.value = Object.fromEntries(open.value.map((r) => [r.key, r.left])));
const clearPick = () => (pick.value = {});

const round2 = (n: number) => Math.round(n * 100) / 100;
const selected = computed(() => open.value.filter((r) => picked(r) > 0));
const selectedTotal = computed(() => round2(selected.value.reduce((s, r) => s + r.unit * picked(r), 0)));
const billTotal = computed(() => round2(payable.value.reduce((s, o) => s + o.subtotal, 0)));
const paidSoFar = computed(() => round2(payable.value.reduce((s, o) => s + o.paidAmount, 0)));
const leftToPay = computed(() => round2(billTotal.value - paidSoFar.value));
const everythingLeft = computed(() => open.value.length > 0 && open.value.every((r) => picked(r) === r.left));

const method = ref<CounterMethod | null>(null);
const busy = ref(false);
const error = ref('');
const cashOpen = ref(false);
const canPay = computed(() => !busy.value && selected.value.length > 0 && method.value !== null);

function startPay() {
  if (!canPay.value) return;
  if (method.value === 'CASH') cashOpen.value = true;
  else void pay(0);
}

async function pay(change: number) {
  cashOpen.value = false;
  if (!method.value || !selected.value.length) return;
  busy.value = true;
  error.value = '';
  try {
    const res = await orders.splitPay(
      payable.value[0].id,
      method.value,
      selected.value.map((r) => ({ orderItemId: r.item.id, quantity: picked(r) })),
    );
    const part = res.payment ? `Part ${res.payment.part} · ${formatTHBLong(res.payment.amount)} ${METHODS.find((m) => m.key === res.payment!.method)?.label ?? ''}` : 'Part paid';
    const text = `Bill #${props.billNumber}: ${part}${change > 0 ? ` · Change ${formatTHBLong(change)}` : ''}${res.billPaid ? ' · bill fully paid' : ''}`;
    emit('paid', { text, billPaid: res.billPaid });
    pick.value = {};
    method.value = null;
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div role="dialog" aria-modal="true" aria-label="Split pay" class="relative w-full max-w-2xl max-h-[92dvh] p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md">
      <div class="flex items-start justify-between gap-gutter-sm">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-brand-yellow uppercase">Split pay · Bill #{{ billNumber }}</span>
          <h2 class="font-headline text-headline-md uppercase">Who pays what</h2>
          <span class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">
            Bill {{ formatTHB(billTotal) }} · Paid {{ formatTHB(paidSoFar) }} · <span class="text-brand-yellow">Left {{ formatTHB(leftToPay) }}</span>
          </span>
        </div>
        <button type="button" aria-label="Close" class="w-12 h-12 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>

      <p class="font-body text-body-sm text-dark-on-surface-variant">Tap the items this person had, then choose how they pay. Their receipt prints with only those items.</p>

      <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col gap-gutter-xs" data-testid="split-lines">
        <div
          v-for="r in open"
          :key="r.key"
          class="p-gutter-sm rounded-lg border flex items-center gap-gutter-sm"
          :class="picked(r) > 0 ? 'border-brand-yellow bg-dark-surface' : 'border-dark-outline-variant bg-dark-surface'"
        >
          <button type="button" class="flex-1 min-w-0 min-h-[48px] text-left flex flex-col justify-center" @click="step(r, picked(r) < r.left ? 1 : -r.left)">
            <span class="font-title text-title-md break-words">
              {{ r.item.name }}
              <span v-if="r.added" class="font-label text-label-sm text-brand-yellow">· #{{ r.orderNumber }}</span>
            </span>
            <span v-for="a in r.addOns" :key="a.id" class="font-body text-body-sm text-brand-yellow">+ {{ a.name }}</span>
            <span v-if="r.item.note" class="font-body text-body-sm text-warning break-words">Note: {{ r.item.note }}</span>
            <span class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">{{ formatTHB(round2(r.unit)) }} each · {{ r.left }} left<template v-if="r.item.paidQuantity"> of {{ r.item.quantity }}</template></span>
          </button>
          <div class="flex items-center gap-gutter-xs shrink-0">
            <button type="button" :aria-label="`One less ${r.item.name}`" :disabled="picked(r) === 0" class="w-12 h-12 rounded-full border border-dark-outline-variant flex items-center justify-center disabled:opacity-40" @click="step(r, -1)">
              <span class="material-symbols-outlined" aria-hidden="true">remove</span>
            </button>
            <span class="w-8 text-center font-title text-title-lg tabular-nums" :class="picked(r) ? 'text-brand-yellow' : 'text-dark-on-surface-variant'">{{ picked(r) }}</span>
            <button type="button" :aria-label="`One more ${r.item.name}`" :disabled="picked(r) >= r.left" class="w-12 h-12 rounded-full border border-dark-outline-variant flex items-center justify-center disabled:opacity-40" @click="step(r, 1)">
              <span class="material-symbols-outlined" aria-hidden="true">add</span>
            </button>
          </div>
        </div>
        <p v-if="!open.length" class="text-dark-on-surface-variant">Nothing left to pay on this bill.</p>
        <div v-for="r in done" :key="r.key" class="px-gutter-sm py-gutter-xs flex items-center justify-between gap-gutter-sm text-dark-on-surface-variant opacity-70">
          <span class="font-body text-body-md line-through break-words">{{ r.item.quantity }}× {{ r.item.name }}</span>
          <span class="font-label text-label-sm uppercase text-success">Paid</span>
        </div>
      </div>

      <div class="flex flex-col gap-gutter-sm border-t border-dark-outline-variant pt-gutter-sm">
        <div class="flex items-center justify-between gap-gutter-sm">
          <button
            type="button"
            class="min-h-[44px] px-gutter-md rounded-full border font-label text-label-md"
            :class="everythingLeft ? 'border-brand-yellow text-brand-yellow' : 'border-dark-outline-variant'"
            :disabled="!open.length"
            @click="everythingLeft ? clearPick() : selectAllLeft()"
          >
            {{ everythingLeft ? 'Clear selection' : 'Select everything left' }}
          </button>
          <span class="flex items-baseline gap-gutter-xs">
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">This person</span>
            <span class="font-headline text-headline-md text-brand-yellow tabular-nums" data-testid="split-selected">{{ formatTHB(selectedTotal) }}</span>
          </span>
        </div>
        <div class="grid grid-cols-3 gap-gutter-xs" role="group" aria-label="Payment method">
          <button
            v-for="m in METHODS"
            :key="m.key"
            type="button"
            :aria-pressed="method === m.key"
            class="min-h-[48px] rounded-full bg-dark-surface border font-label text-label-md"
            :class="method === m.key ? 'border-brand-yellow text-brand-yellow' : 'border-dark-outline-variant'"
            @click="method = m.key"
          >
            {{ m.label }}
          </button>
        </div>
        <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md text-center">{{ error }}</p>
        <button type="button" :disabled="!canPay" class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg disabled:opacity-50" @click="startPay">
          <template v-if="busy">Paying…</template>
          <template v-else-if="!selected.length">Choose this person's items</template>
          <template v-else-if="!method">Choose how they pay</template>
          <template v-else>Take {{ formatTHB(selectedTotal) }} · {{ METHODS.find((m) => m.key === method)?.label }}{{ everythingLeft ? ' · finishes the bill' : '' }}</template>
        </button>
      </div>
    </div>
    <CashModal v-if="cashOpen" :total="selectedTotal" :title="`Take cash · Bill #${billNumber}`" confirm-label="Received · Pay this part" @close="cashOpen = false" @confirm="(r) => pay(r.change)" />
  </div>
</template>
