import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/lib/api';
import { SIZE_LABEL } from '@/lib/types';
import type { MenuItem, Order, PaymentMethod, PizzaSize, StockWarning } from '@/lib/types';

/** What the cashier picked in the options window (size, and the two flavours for Half & Half). */
export interface LineOptions {
  size: PizzaSize;
  price: number;
  halves?: [MenuItem, MenuItem];
}

interface CartLine {
  /** Identical picks (same item, size, flavour pair) share one line. */
  key: string;
  menu: MenuItem;
  size: PizzaSize | null;
  halves: [MenuItem, MenuItem] | null;
  label: string;
  detail: string | null;
  unitPrice: number;
  quantity: number;
}

export const useCartStore = defineStore('cart', () => {
  const lines = ref<CartLine[]>([]);
  const payNow = ref(true);
  const paymentMethod = ref<PaymentMethod>('CASH');
  const submitting = ref(false);

  const itemCount = computed(() => lines.value.reduce((n, l) => n + l.quantity, 0));
  // Display only: the server re-prices every line from the database.
  const total = computed(() => lines.value.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0));

  function add(menu: MenuItem, options?: LineOptions) {
    const halves = options?.halves ? ([...options.halves].sort((a, b) => a.name.localeCompare(b.name)) as [MenuItem, MenuItem]) : null;
    const size = options?.size ?? null;
    const key = [menu.id, size ?? '', halves?.map((h) => h.id).join(',') ?? ''].join('|');
    const existing = lines.value.find((l) => l.key === key);
    if (existing) {
      existing.quantity = Math.min(99, existing.quantity + 1);
      return;
    }
    lines.value.push({
      key,
      menu,
      size,
      halves,
      label: halves ? `${halves[0].name} + ${halves[1].name}` : menu.name,
      detail: size ? `${halves ? `${menu.name} · ` : ''}${SIZE_LABEL[size]}` : null,
      unitPrice: options?.price ?? menu.price,
      quantity: 1,
    });
  }

  function change(key: string, delta: number) {
    const line = lines.value.find((l) => l.key === key);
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
          items: lines.value.map((l) => ({
            menuItemId: l.menu.id,
            quantity: l.quantity,
            ...(l.size ? { size: l.size } : {}),
            ...(l.halves ? { halves: [l.halves[0].id, l.halves[1].id] } : {}),
          })),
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
