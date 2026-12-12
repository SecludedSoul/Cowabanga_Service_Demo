<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import LiffShell from '@/components/liff/LiffShell.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { ApiError } from '@/lib/api';
import { groupOrderItems } from '@/lib/orderItems';
import { elapsed } from '@/lib/format';
import type { Order } from '@/lib/types';
import { useOrdersStore } from '@/stores/orders';

const orders = useOrdersStore();

// One ticking clock drives every elapsed timer on the screen.
const now = ref(Date.now());
let tick: number | undefined;

const error = ref('');
const busy = ref<string | null>(null);
// Handed-over orders that still await payment belong to the cashier, not the kitchen.
const active = computed(() => orders.byAge.filter((o) => o.orderStatus !== 'COMPLETED'));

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
const accept = (o: Order) => run(o, () => orders.accept(o.id));
const ready = (o: Order) => run(o, () => orders.markReady(o.id));

async function refresh() {
  error.value = '';
  await orders.load().catch((e) => (error.value = e instanceof ApiError ? e.message : 'Could not reach the server'));
}

onMounted(async () => {
  tick = window.setInterval(() => (now.value = Date.now()), 1000);
  await refresh();
  orders.connect();
});
onBeforeUnmount(() => {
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

    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>
    <p v-if="!active.length" class="text-dark-on-surface-variant text-center py-gutter-xl">No active orders. New tickets appear here live.</p>

    <article
      v-for="o in active"
      :key="o.id"
      class="p-gutter-md rounded-xl bg-dark-surface-container border flex flex-col gap-gutter-md"
      :class="o.orderStatus === 'NEW' ? 'border-brand-yellow' : 'border-dark-outline-variant'"
    >
      <div class="flex items-center justify-between gap-gutter-sm">
        <div class="flex items-center gap-gutter-sm min-w-0">
          <span class="font-headline text-headline-lg-mobile tabular-nums" :class="o.orderStatus === 'NEW' ? 'text-brand-yellow' : ''">#{{ o.orderNumber }}</span>
          <StatusBadge v-if="o.orderStatus === 'NEW'" tone="warning">New</StatusBadge>
          <StatusBadge v-else-if="o.orderStatus === 'PREPARING'" tone="neutral"><span class="text-brand-yellow">In oven</span></StatusBadge>
          <StatusBadge v-else tone="success">Ready</StatusBadge>
        </div>
        <div class="flex items-center gap-gutter-xs shrink-0">
          <span class="material-symbols-outlined" :class="o.orderStatus === 'NEW' ? 'text-brand-yellow' : 'text-dark-on-surface-variant'" aria-hidden="true">timer</span>
          <span class="font-title text-title-md tabular-nums">{{ elapsed(o.createdAt, now) }}</span>
        </div>
      </div>

      <ul class="flex flex-col gap-gutter-xs border-y border-dark-outline-variant py-gutter-sm">
        <li v-for="g in groupOrderItems(o.items)" :key="g.item.id" class="font-title text-title-md">
          {{ g.item.quantity }}× {{ g.item.name }}
          <span v-for="a in g.addOns" :key="a.id" class="block pl-gutter-md font-body text-body-md text-brand-yellow">+ {{ a.name }}</span>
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
      <div v-else class="w-full min-h-[52px] rounded-full border border-success text-success font-label text-label-lg flex items-center justify-center gap-gutter-sm">
        <span class="material-symbols-outlined" aria-hidden="true">done_all</span>
        Ready for Pickup
      </div>
    </article>
  </LiffShell>
</template>
