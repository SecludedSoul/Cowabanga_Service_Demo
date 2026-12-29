<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import StatusBadge from '@/components/StatusBadge.vue';
import VoidOrderModal from '@/components/VoidOrderModal.vue';
import { api, ApiError } from '@/lib/api';
import { orderMethodLabel } from '@/lib/deliveryPlatforms';
import { bangkokClock, formatTHB } from '@/lib/format';
import { groupOrderItems } from '@/lib/orderItems';
import type { Order } from '@/lib/types';

/**
 * Every order of today (any status), newest first, on the Owner / Manager dashboard. This is where an order that should
 * never have been rung up is voided (cashiers have no Void). `refreshKey` changes with every dashboard refresh so the list
 * follows the shop without a reload; `voided` tells the dashboard to refresh its totals at once.
 */
const props = defineProps<{ refreshKey: string | number }>();
const emit = defineEmits<{ voided: [] }>();

const orders = ref<Order[]>([]);
const loading = ref(true);
const message = ref('');
const voiding = ref<Order | null>(null);
const busy = ref(false);
const voidError = ref('');

const newestFirst = computed(() => [...orders.value].reverse());
const err = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');
const time = (iso: string) => bangkokClock(new Date(iso));
// A void is final and a rejected order already has its own flow: only live, normal orders can be voided here.
const voidable = (o: Order) => o.paymentStatus !== 'VOID' && o.orderStatus !== 'CANCELLED' && o.orderStatus !== 'REJECT_PENDING' && o.orderStatus !== 'REJECTED';
const label = (o: Order) =>
  o.paymentStatus === 'VOID' ? 'Voided' : o.orderStatus === 'PREPARING' ? 'In oven' : o.orderStatus === 'COMPLETED' ? 'Handed over' : o.orderStatus === 'REJECT_PENDING' ? 'Rejected' : o.orderStatus === 'REJECTED' ? 'Rejected' : o.orderStatus.toLowerCase();
const tone = (o: Order) => (o.paymentStatus === 'VOID' || o.orderStatus === 'REJECTED' || o.orderStatus === 'REJECT_PENDING' ? 'danger' : o.orderStatus === 'READY' ? 'success' : o.orderStatus === 'NEW' ? 'warning' : 'neutral');

async function load() {
  try {
    orders.value = (await api<{ orders: Order[] }>('/orders?scope=today')).orders;
    message.value = '';
  } catch (e) {
    message.value = err(e);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(() => props.refreshKey, load);

async function submitVoid(reason: string, returnStock: boolean) {
  if (!voiding.value) return;
  busy.value = true;
  voidError.value = '';
  try {
    await api(`/orders/${voiding.value.id}/void`, { body: { reason, returnStock } });
    message.value = `#${voiding.value.orderNumber} voided${returnStock ? ': ingredients returned to stock' : ''}`;
    voiding.value = null;
    emit('voided');
    await load();
  } catch (e) {
    voidError.value = err(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-md max-h-[75vh] overflow-y-auto content-start">
    <p v-if="message" role="status" class="col-span-full p-gutter-sm rounded-lg bg-dark-surface-container border border-dark-outline-variant font-label text-label-md text-center">{{ message }}</p>
    <p v-if="loading" class="col-span-full text-dark-on-surface-variant">Loading today's orders…</p>
    <p v-else-if="!newestFirst.length" class="col-span-full text-dark-on-surface-variant">No orders today.</p>
    <article v-for="o in newestFirst" :key="o.id" class="p-gutter-md rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm" :class="o.paymentStatus === 'VOID' ? 'opacity-60' : ''">
      <div class="flex items-center justify-between gap-gutter-sm">
        <span class="font-headline text-headline-md tabular-nums">#{{ o.orderNumber }} <span class="font-label text-label-md text-dark-on-surface-variant">{{ time(o.createdAt) }}</span></span>
        <div class="flex gap-gutter-xs">
          <StatusBadge :tone="tone(o)">{{ label(o) }}</StatusBadge>
          <StatusBadge :tone="o.paymentStatus === 'PAID' ? 'success' : o.paymentStatus === 'VOID' ? 'danger' : 'warning'">{{ o.paymentStatus }}</StatusBadge>
        </div>
      </div>
      <p v-if="o.billOrderNumber" class="-mt-gutter-xs font-label text-label-md text-brand-yellow">+ Added to bill #{{ o.billOrderNumber }}</p>
      <ul class="text-body-md text-dark-on-surface-variant">
        <li v-for="g in groupOrderItems(o.items)" :key="g.item.id">
          {{ g.item.quantity }}× {{ g.item.name }}
          <span v-for="a in g.addOns" :key="a.id" class="block pl-gutter-md text-brand-yellow">+ {{ a.name }}</span>
          <span v-if="g.item.note" class="block pl-gutter-md text-warning break-words">Note: {{ g.item.note }}</span>
        </li>
      </ul>
      <div class="flex items-center justify-between border-t border-dark-outline-variant pt-gutter-sm">
        <span class="text-dark-on-surface-variant font-label text-label-md uppercase">{{ orderMethodLabel(o) }}<template v-if="o.externalOrderRef"> · {{ o.externalOrderRef }}</template></span>
        <span class="font-title text-title-lg text-brand-yellow tabular-nums">{{ formatTHB(o.totalAmount) }}</span>
      </div>
      <p v-if="o.paymentStatus === 'VOID' && o.voidReason" class="font-body text-body-sm text-danger">Voided: {{ o.voidReason }}</p>
      <button v-if="voidable(o)" type="button" class="min-h-[44px] rounded-full border border-danger text-danger font-label text-label-md" @click="voidError = ''; voiding = o">Void order</button>
    </article>
  </div>
  <VoidOrderModal v-if="voiding" :order="voiding" :busy="busy" :error="voidError" @close="voiding = null" @submit="submitVoid" />
</template>
