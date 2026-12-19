<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import { orderMethodLabel } from '@/lib/deliveryPlatforms';
import { bangkokClock, formatTHB } from '@/lib/format';
import { useScrollLock } from '@/lib/scrollLock';
import type { Order } from '@/lib/types';

/**
 * Today's paid bills, newest first, each with "Print receipt" (a reprint marked REPRINT on paper). The receipt itself
 * printed automatically when the bill was paid; this is for a lost or extra copy. Only today's bills (server checks too).
 */
const emit = defineEmits<{ close: [] }>();
useScrollLock(); // the page behind stays put while this dialog is open

const orders = ref<Order[]>([]);
const loading = ref(true);
const message = ref<{ kind: 'ok' | 'error'; text: string } | null>(null);
const printing = ref<string | null>(null);

const err = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

interface Bill {
  key: string;
  numbers: string[];
  paidAt: string;
  total: number;
  method: string;
  ref: string | null;
  itemCount: number;
}

// One entry per bill (orders added to a bill are paid and printed together). Voided / rejected orders are not on a receipt.
const bills = computed<Bill[]>(() => {
  const byBill = new Map<string, Order[]>();
  for (const o of orders.value) {
    if (o.paymentStatus !== 'PAID' || o.orderStatus === 'CANCELLED' || o.orderStatus === 'REJECTED' || o.orderStatus === 'REJECT_PENDING') continue;
    const key = o.billOrderId ?? o.id;
    byBill.set(key, [...(byBill.get(key) ?? []), o]);
  }
  return [...byBill.entries()]
    .map(([key, members]) => {
      const sorted = [...members].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const paidAt = sorted.reduce((t, o) => (o.paidAt && o.paidAt > t ? o.paidAt : t), sorted[0].paidAt ?? sorted[0].createdAt);
      return {
        key,
        numbers: sorted.map((o) => o.orderNumber),
        paidAt,
        total: sorted.reduce((s, o) => s + o.totalAmount, 0),
        method: orderMethodLabel(sorted[0]),
        ref: sorted[0].externalOrderRef,
        itemCount: sorted.reduce((s, o) => s + o.items.filter((i) => !i.parentItemId).reduce((q, i) => q + i.quantity, 0), 0),
      };
    })
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
});

onMounted(async () => {
  try {
    orders.value = (await api<{ orders: Order[] }>('/orders?scope=today')).orders;
  } catch (e) {
    message.value = { kind: 'error', text: err(e) };
  } finally {
    loading.value = false;
  }
});

async function reprint(b: Bill) {
  if (printing.value) return;
  printing.value = b.key;
  message.value = null;
  try {
    await api(`/orders/${b.key}/receipt`, { method: 'POST' });
    message.value = { kind: 'ok', text: `Receipt for #${b.numbers.join(', #')} sent to the printer` };
  } catch (e) {
    message.value = { kind: 'error', text: err(e) };
  } finally {
    printing.value = null;
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div role="dialog" aria-modal="true" aria-label="Today's receipts" class="relative w-full max-w-lg max-h-[90vh] p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md">
      <div class="flex items-start justify-between gap-gutter-sm">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-brand-yellow uppercase">Print again</span>
          <h2 class="font-headline text-headline-md uppercase">Today's receipts</h2>
        </div>
        <button type="button" aria-label="Close" class="w-12 h-12 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>
      <p
        v-if="message"
        role="status"
        class="p-gutter-sm rounded-lg font-label text-label-md text-center"
        :class="message.kind === 'ok' ? 'bg-success text-on-success' : 'bg-danger text-on-danger'"
      >
        {{ message.text }}
      </p>
      <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col gap-gutter-sm" data-testid="receipt-list">
        <p v-if="loading" class="text-dark-on-surface-variant">Loading today's bills…</p>
        <p v-else-if="!bills.length" class="text-dark-on-surface-variant">No paid bills today.</p>
        <article v-for="b in bills" :key="b.key" class="p-gutter-md rounded-xl bg-dark-surface border border-dark-outline-variant flex items-center justify-between gap-gutter-md">
          <div class="flex flex-col min-w-0">
            <span class="font-headline text-title-lg tabular-nums truncate">#{{ b.numbers.join(' + #') }}</span>
            <span class="font-label text-label-md text-dark-on-surface-variant">
              Paid {{ bangkokClock(new Date(b.paidAt)) }} · {{ b.method }}<template v-if="b.ref"> · {{ b.ref }}</template> · {{ b.itemCount }} item{{ b.itemCount === 1 ? '' : 's' }}
            </span>
          </div>
          <div class="flex items-center gap-gutter-sm shrink-0">
            <span class="font-title text-title-lg text-brand-yellow tabular-nums">{{ formatTHB(b.total) }}</span>
            <button
              type="button"
              class="min-h-[48px] px-gutter-md rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md flex items-center gap-gutter-xs disabled:opacity-60"
              :disabled="printing !== null"
              @click="reprint(b)"
            >
              <span class="material-symbols-outlined" :class="printing === b.key ? 'animate-spin' : ''" aria-hidden="true">{{ printing === b.key ? 'progress_activity' : 'print' }}</span>
              Print
            </button>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>
