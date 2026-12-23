import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/lib/api';
import type { Order, PaymentMethod, SingleMethod, SplitPayment } from '@/lib/types';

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

  // --- live feed (SSE, cookie-authenticated, same origin) ---------------------------------------------------------
  // A browser EventSource retries by itself after a dropped connection, but NOT when the answer is an HTTP error: during
  // a server restart or deploy the proxy answers 502, and the EventSource is then closed for good. Without the reopen
  // below an open POS or kitchen tab would silently stop receiving orders until someone refreshed the page.
  let wanted = false;
  let retryTimer: number | undefined;
  let retryDelay = 2000;

  function open() {
    const es = new EventSource('/api/orders/stream');
    source = es;
    es.onopen = () => {
      connected.value = true;
      retryDelay = 2000;
      // After a reconnect we may have missed events: resync once.
      if (hasConnectedBefore) void resync();
      hasConnectedBefore = true;
    };
    es.onerror = () => {
      connected.value = false;
      if (es.readyState === EventSource.CLOSED) scheduleReopen();
    };
    es.addEventListener('order.created', (e) => upsert(JSON.parse((e as MessageEvent).data) as Order, true));
    es.addEventListener('order.updated', (e) => upsert(JSON.parse((e as MessageEvent).data) as Order));
  }

  function scheduleReopen() {
    source?.close();
    source = null;
    window.clearTimeout(retryTimer);
    if (!wanted) return;
    retryTimer = window.setTimeout(() => {
      if (wanted && !source) open();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15_000); // 2s, 4s, 8s, then every 15s until the server is back
  }

  /** Drop the current connection and open a fresh one now (it then resyncs the order list). */
  function reopenNow() {
    if (!wanted) return;
    window.clearTimeout(retryTimer);
    source?.close();
    source = null;
    retryDelay = 2000;
    open();
  }
  // A tablet that slept or lost wifi can hold a dead connection that never reports an error: start fresh when the page is back.
  const onVisible = () => {
    if (!document.hidden) reopenNow();
  };

  function connect(handler?: (order: Order) => void) {
    onNewOrder = handler;
    if (wanted) return;
    wanted = true;
    open();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', reopenNow);
  }

  function disconnect() {
    wanted = false;
    window.clearTimeout(retryTimer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', reopenNow);
    source?.close();
    source = null;
    onNewOrder = undefined;
    connected.value = false;
    hasConnectedBefore = false;
    retryDelay = 2000;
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
  /** Settle a Pay Later bill: the server pays every unpaid order of the bill (items added later included). */
  async function pay(id: string, paymentMethod: PaymentMethod, deliveryPlatform?: string | null, delivery?: { total: number | null; ref: string }) {
    const extra = paymentMethod === 'DELIVERY' ? { deliveryPlatform, deliveryTotal: delivery?.total ?? null, externalOrderRef: delivery?.ref.trim() ? delivery.ref.trim() : null } : {};
    const res = await api<{ order: Order; orders: Order[] }>(`/orders/${id}/pay`, { body: { paymentMethod, ...extra } });
    (res.orders?.length ? res.orders : [res.order]).forEach((o) => upsert(o));
  }

  /** Split pay: one person pays for their own items of a bill. Every order of the bill comes back updated. */
  async function splitPay(id: string, paymentMethod: Exclude<SingleMethod, 'DELIVERY'>, items: Array<{ orderItemId: string; quantity: number }>) {
    const res = await api<{ payment: SplitPayment | null; orders: Order[]; billPaid: boolean }>(`/orders/${id}/split-pay`, { body: { paymentMethod, items } });
    res.orders.forEach((o) => upsert(o));
    return res;
  }

  return { orders, byAge, connected, load, connect, disconnect, accept, markReady, complete, reject, confirmReject, returnToKitchen, pay, splitPay };
});
