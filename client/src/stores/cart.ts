import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/lib/api';
import type { MenuItem, Order, PaymentMethod, StockWarning } from '@/lib/types';

interface CartLine {
  menu: MenuItem;
  quantity: number;
}

export const useCartStore = defineStore('cart', () => {
  const lines = ref<CartLine[]>([]);
  const payNow = ref(true);
  const paymentMethod = ref<PaymentMethod>('CASH');
  const submitting = ref(false);

  const itemCount = computed(() => lines.value.reduce((n, l) => n + l.quantity, 0));
  // Display only: the server re-prices every line from the database.
  const total = computed(() => lines.value.reduce((sum, l) => sum + l.menu.price * l.quantity, 0));

  function add(menu: MenuItem) {
    const existing = lines.value.find((l) => l.menu.id === menu.id);
    if (existing) existing.quantity = Math.min(99, existing.quantity + 1);
    else lines.value.push({ menu, quantity: 1 });
  }

  function change(menuId: string, delta: number) {
    const line = lines.value.find((l) => l.menu.id === menuId);
    if (!line) return;
    line.quantity = Math.min(99, line.quantity + delta);
    if (line.quantity <= 0) lines.value = lines.value.filter((l) => l !== line);
  }

  function clear() {
    lines.value = [];
    payNow.value = true;
    paymentMethod.value = 'CASH';
  }

  async function submit(): Promise<{ order: Order; stockWarnings: StockWarning[] }> {
    submitting.value = true;
    try {
      const result = await api<{ order: Order; stockWarnings: StockWarning[] }>('/orders', {
        body: {
          items: lines.value.map((l) => ({ menuItemId: l.menu.id, quantity: l.quantity })),
          paymentMethod: paymentMethod.value,
          payNow: payNow.value,
        },
      });
      clear();
      return result;
    } finally {
      submitting.value = false;
    }
  }

  return { lines, payNow, paymentMethod, submitting, itemCount, total, add, change, clear, submit };
});
