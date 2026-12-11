import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/lib/api';
import type { Order, PaymentMethod } from '@/lib/types';

// In-flight orders, plus handed-over orders that still owe payment (pay-after-service).
const isActive = (o: Order) =>
  (['NEW', 'PREPARING', 'READY'].includes(o.orderStatus) && o.paymentStatus !== 'VOID') ||
  (o.orderStatus === 'COMPLETED' && o.paymentStatus === 'UNPAID');

export const useOrdersStore = defineStore('orders', () => {
  const orders = ref<Order[]>([]);
  const connected = ref(false);
  let source: EventSource | null = null;
  let hasConnectedBefore = false;

  const byAge = computed(() => [...orders.value].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));

  async function load() {
    orders.value = (await api<{ orders: Order[] }>('/orders?scope=active')).orders;
  }

  function upsert(order: Order) {
    const i = orders.value.findIndex((o) => o.id === order.id);
    if (!isActive(order)) {
      if (i >= 0) orders.value.splice(i, 1);
    } else if (i >= 0) {
      orders.value[i] = order;
    } else {
      orders.value.push(order);
    }
  }

  /** Live updates over SSE (cookie-authenticated, same origin). EventSource auto-reconnects. */
  function connect() {
    if (source) return;
    source = new EventSource('/api/orders/stream');
    source.onopen = () => {
      connected.value = true;
      // After a reconnect we may have missed events — resync once.
      if (hasConnectedBefore) void load();
      hasConnectedBefore = true;
    };
    source.onerror = () => {
      connected.value = false;
    };
    for (const event of ['order.created', 'order.updated']) {
      source.addEventListener(event, (e) => upsert(JSON.parse((e as MessageEvent).data) as Order));
    }
  }

  function disconnect() {
    source?.close();
    source = null;
    connected.value = false;
    hasConnectedBefore = false;
  }

  const act = async (id: string, action: 'accept' | 'ready' | 'complete') =>
    upsert((await api<{ order: Order }>(`/orders/${id}/${action}`, { method: 'POST', body: {} })).order);

  const accept = (id: string) => act(id, 'accept');
  const markReady = (id: string) => act(id, 'ready');
  const complete = (id: string) => act(id, 'complete');
  async function pay(id: string, paymentMethod: PaymentMethod) {
    upsert((await api<{ order: Order }>(`/orders/${id}/pay`, { body: { paymentMethod } })).order);
  }

  return { orders, byAge, connected, load, connect, disconnect, accept, markReady, complete, pay };
});
