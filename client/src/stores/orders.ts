import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/lib/api';
import type { Order, PaymentMethod } from '@/lib/types';

// In-flight orders, plus handed-over orders that still owe payment (pay-after-service).
const isActive = (o: Order) =>
  (['NEW', 'PREPARING', 'READY', 'REJECT_PENDING'].includes(o.orderStatus) && o.paymentStatus !== 'VOID') ||
  (o.orderStatus === 'COMPLETED' && o.paymentStatus === 'UNPAID');

export const useOrdersStore = defineStore('orders', () => {
  const orders = ref<Order[]>([]);
  const connected = ref(false);
  let source: EventSource | null = null;
  let hasConnectedBefore = false;
  /** Set by the kitchen screen: called for every order that appears while it is open. */
  let onNewOrder: ((order: Order) => void) | undefined;

  const byAge = computed(() => [...orders.value].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));

  async function load() {
    orders.value = (await api<{ orders: Order[] }>('/orders?scope=active')).orders;
  }

  function upsert(order: Order, announce = false) {
    const i = orders.value.findIndex((o) => o.id === order.id);
    if (announce && i < 0 && order.orderStatus === 'NEW' && isActive(order)) onNewOrder?.(order);
    if (!isActive(order)) {
      if (i >= 0) orders.value.splice(i, 1);
    } else if (i >= 0) {
      orders.value[i] = order;
    } else {
      orders.value.push(order);
    }
  }

  /** After a dropped connection: reload, and announce NEW orders that arrived while we were offline. */
  async function resync() {
    const known = new Set(orders.value.map((o) => o.id));
    await load();
    orders.value.filter((o) => o.orderStatus === 'NEW' && !known.has(o.id)).forEach((o) => onNewOrder?.(o));
  }

  /** Live updates over SSE (cookie-authenticated, same origin). EventSource auto-reconnects. */
  function connect(handler?: (order: Order) => void) {
    onNewOrder = handler;
    if (source) return;
    source = new EventSource('/api/orders/stream');
    source.onopen = () => {
      connected.value = true;
      // After a reconnect we may have missed events — resync once.
      if (hasConnectedBefore) void resync();
      hasConnectedBefore = true;
    };
    source.onerror = () => {
      connected.value = false;
    };
    source.addEventListener('order.created', (e) => upsert(JSON.parse((e as MessageEvent).data) as Order, true));
    source.addEventListener('order.updated', (e) => upsert(JSON.parse((e as MessageEvent).data) as Order));
  }

  function disconnect() {
    source?.close();
    source = null;
    onNewOrder = undefined;
    connected.value = false;
    hasConnectedBefore = false;
  }

  const act = async (id: string, action: 'accept' | 'ready' | 'complete') =>
    upsert((await api<{ order: Order }>(`/orders/${id}/${action}`, { method: 'POST', body: {} })).order);

  const accept = (id: string) => act(id, 'accept');
  const markReady = (id: string) => act(id, 'ready');
  const complete = (id: string) => act(id, 'complete');
  /** Kitchen: reject the whole order (the counter must confirm). */
  async function reject(id: string, reasons: string[], note: string) {
    upsert((await api<{ order: Order }>(`/orders/${id}/reject`, { method: 'POST', body: { reasons, note: note.trim() || null } })).order);
  }
  /** Counter: confirm the rejection (stock goes back, the sale no longer counts). */
  async function confirmReject(id: string, resolution: string, note: string) {
    upsert((await api<{ order: Order }>(`/orders/${id}/reject/confirm`, { method: 'POST', body: { resolution, note: note.trim() || null } })).order);
  }
  /** Counter: the kitchen makes the order after all. */
  async function returnToKitchen(id: string, note = '') {
    upsert((await api<{ order: Order }>(`/orders/${id}/reject/return`, { method: 'POST', body: { note: note.trim() || null } })).order);
  }
  async function pay(id: string, paymentMethod: PaymentMethod) {
    upsert((await api<{ order: Order }>(`/orders/${id}/pay`, { body: { paymentMethod } })).order);
  }

  return { orders, byAge, connected, load, connect, disconnect, accept, markReady, complete, reject, confirmReject, returnToKitchen, pay };
});
