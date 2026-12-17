import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { SIZE_LABEL } from '@/lib/types';
import { parseAppPrice } from '@/lib/deliveryPlatforms';
import type { MenuItem, Order, PaymentMethod, PizzaSize, StockWarning } from '@/lib/types';

/** What the cashier picked in the options window (size, and the two flavours for Half & Half). */
export interface LineOptions {
  /** Absent for a pizza that is not sold in sizes. */
  size?: PizzaSize;
  /** Price of the pizza itself (the chosen size), without add-ons. */
  price: number;
  halves?: [MenuItem, MenuItem];
  /** Add-ons ticked for this pizza (ADD_ON menu items), one of each. */
  addOns?: MenuItem[];
}

interface CartLine {
  /** Identical picks (same item, size, flavour pair) share one line. */
  key: string;
  menu: MenuItem;
  size: PizzaSize | null;
  halves: [MenuItem, MenuItem] | null;
  label: string;
  detail: string | null;
  /** Add-on names, shown as "+ name" notes under the line. */
  addOnNames: string[];
  addOnIds: string[];
  /** Pizza price + add-ons, per pizza (display only; the server re-prices). */
  unitPrice: number;
  quantity: number;
  /** Remark for the kitchen ("less cheese"). Empty = none. */
  note: string;
}

let lineSeq = 0;

export const useCartStore = defineStore('cart', () => {
  const lines = ref<CartLine[]>([]);
  /**
   * Pay Later is the default (user decision 2026-12-18): most customers pay when they leave. A Pay Later order has no
   * payment method to choose here; it is chosen at "Mark paid" in the Orders drawer. Until then the order carries CASH as
   * a placeholder (the column is required); reports only count PAID orders, by the method they were paid with.
   */
  const payNow = ref(false);
  const paymentMethod = ref<PaymentMethod>('CASH');
  /** Which delivery platform, when paymentMethod is DELIVERY (Grab / LINE MAN / ShopeeFood). Required then. */
  const deliveryPlatform = ref<string | null>(null);
  /** Delivery: the price shown in the delivery app, as typed (it becomes the order total) and the app's order code. */
  const deliveryTotal = ref('');
  const deliveryRef = ref('');
  const submitting = ref(false);
  /**
   * "Add to bill": set while the cashier adds items to an unpaid Pay Later bill (its first order). The cart then has no
   * payment choices: the items become their own kitchen ticket on that bill, paid together with it.
   */
  const targetBill = ref<{ id: string; orderNumber: string } | null>(null);

  // Pay Later: no method yet, so clear any Delivery choice (platform, app price, code) left from Pay Now.
  watch(payNow, (now) => {
    if (now) return;
    paymentMethod.value = 'CASH';
    deliveryPlatform.value = null;
    deliveryTotal.value = '';
    deliveryRef.value = '';
  });

  const itemCount = computed(() => lines.value.reduce((n, l) => n + l.quantity, 0));
  // Display only: the server re-prices every line from the database.
  const total = computed(() => lines.value.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0));
  /** The app price once it is a valid number, else null. */
  const appTotal = computed(() => (paymentMethod.value === 'DELIVERY' ? parseAppPrice(deliveryTotal.value) : null));
  /** What the customer is charged: the app price for Delivery, else the menu total. */
  const chargeTotal = computed(() => appTotal.value ?? total.value);

  function add(menu: MenuItem, options?: LineOptions) {
    const halves = options?.halves ? ([...options.halves].sort((a, b) => a.name.localeCompare(b.name)) as [MenuItem, MenuItem]) : null;
    const size = options?.size ?? null;
    const addOns = [...(options?.addOns ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    const key = [menu.id, size ?? '', halves?.map((h) => h.id).join(',') ?? '', addOns.map((a) => a.id).join(',')].join('|');
    // Another tap on the same pick adds to the line, unless that line carries a remark: then it is a different dish.
    const existing = lines.value.find((l) => l.key.split('#')[0] === key && !l.note);
    if (existing) {
      existing.quantity = Math.min(99, existing.quantity + 1);
      return;
    }
    lines.value.push({
      key: lines.value.some((l) => l.key === key) ? `${key}#${++lineSeq}` : key,
      menu,
      size,
      halves,
      label: halves ? `${halves[0].name} + ${halves[1].name}` : menu.name,
      detail: size ? `${halves ? `${menu.name} · ` : ''}${SIZE_LABEL[size]}` : null,
      addOnNames: addOns.map((a) => a.name),
      addOnIds: addOns.map((a) => a.id),
      unitPrice: (options?.price ?? menu.price) + addOns.reduce((sum, a) => sum + a.price, 0),
      quantity: 1,
      note: '',
    });
  }

  function setNote(key: string, note: string) {
    const line = lines.value.find((l) => l.key === key);
    if (line) line.note = note.slice(0, 200);
  }

  function change(key: string, delta: number) {
    const line = lines.value.find((l) => l.key === key);
    if (!line) return;
    line.quantity = Math.min(99, line.quantity + delta);
    if (line.quantity <= 0) lines.value = lines.value.filter((l) => l !== line);
  }

  /**
   * Cart lines that can no longer be sold as picked, judged by the current menu: the item (or a flavour / add-on) was
   * switched off or deleted, or the chosen size is not sold any more. The server refuses them too; this tells the cashier first.
   */
  function unavailableKeys(menuItems: MenuItem[]): Set<string> {
    const byId = new Map(menuItems.map((m) => [m.id, m]));
    const gone = new Set<string>();
    if (!menuItems.length) return gone; // menu not loaded yet: say nothing
    const sells = (m: MenuItem | undefined, size: PizzaSize | null) => !!m && (size ? m.sizes.some((s) => s.size === size) : m.sizes.length === 0);
    for (const l of lines.value) {
      const cur = byId.get(l.menu.id);
      const ok = sells(cur, l.size) && (l.halves ?? []).every((h) => sells(byId.get(h.id), l.size)) && l.addOnIds.every((id) => byId.has(id));
      if (!ok) gone.add(l.key);
    }
    return gone;
  }

  /** Refresh the prices shown on the lines from the current menu (the server always re-prices anyway). Returns true if any changed. */
  function reprice(menuItems: MenuItem[]): boolean {
    const byId = new Map(menuItems.map((m) => [m.id, m]));
    let changed = false;
    for (const l of lines.value) {
      const cur = byId.get(l.menu.id);
      if (!cur) continue;
      const base = l.size ? cur.sizes.find((s) => s.size === l.size)?.price : cur.price;
      if (base === undefined) continue;
      const price = base + l.addOnIds.reduce((sum, id) => sum + (byId.get(id)?.price ?? 0), 0);
      if (price !== l.unitPrice) {
        l.unitPrice = price;
        changed = true;
      }
    }
    return changed;
  }

  function clear() {
    lines.value = [];
    payNow.value = false;
    paymentMethod.value = 'CASH';
    deliveryPlatform.value = null;
    deliveryTotal.value = '';
    deliveryRef.value = '';
    targetBill.value = null;
  }

  /** Start adding items to an unpaid bill. Lines already in the cart stay (the cashier may have started typing them). */
  function addTo(bill: { id: string; orderNumber: string }) {
    targetBill.value = { id: bill.id, orderNumber: bill.orderNumber };
  }
  /** Back to a normal new order (the lines stay). */
  function cancelAddTo() {
    targetBill.value = null;
  }

  const itemsBody = () =>
    lines.value.map((l) => ({
      menuItemId: l.menu.id,
      quantity: l.quantity,
      ...(l.size ? { size: l.size } : {}),
      ...(l.halves ? { halves: [l.halves[0].id, l.halves[1].id] } : {}),
      ...(l.addOnIds.length ? { addOns: l.addOnIds } : {}),
      ...(l.note.trim() ? { note: l.note.trim() } : {}),
    }));

  async function submit(): Promise<{ order: Order; stockWarnings: StockWarning[] }> {
    submitting.value = true;
    try {
      if (targetBill.value) {
        // Payment method and status come from the bill on the server.
        const added = await api<{ order: Order; stockWarnings: StockWarning[] }>(`/orders/${targetBill.value.id}/add`, { body: { items: itemsBody() } });
        clear();
        return added;
      }
      const result = await api<{ order: Order; stockWarnings: StockWarning[] }>('/orders', {
        body: {
          items: itemsBody(),
          paymentMethod: paymentMethod.value,
          ...(paymentMethod.value === 'DELIVERY'
            ? { deliveryPlatform: deliveryPlatform.value, deliveryTotal: appTotal.value, ...(deliveryRef.value.trim() ? { externalOrderRef: deliveryRef.value.trim() } : {}) }
            : {}),
          payNow: payNow.value,
        },
      });
      clear();
      return result;
    } finally {
      submitting.value = false;
    }
  }

  return { lines, payNow, paymentMethod, deliveryPlatform, deliveryTotal, deliveryRef, submitting, targetBill, itemCount, total, appTotal, chargeTotal, add, change, setNote, unavailableKeys, reprice, clear, addTo, cancelAddTo, submit };
});
