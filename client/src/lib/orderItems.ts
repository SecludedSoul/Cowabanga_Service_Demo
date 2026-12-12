import type { OrderItem } from '@/lib/types';

/** A pizza/drink line with the add-ons that were ticked for it (shown as notes underneath). */
export interface OrderLineGroup {
  item: OrderItem;
  addOns: OrderItem[];
}

/** Orders store add-ons as child rows (parentItemId); screens show them as notes under their pizza. */
export function groupOrderItems(items: OrderItem[]): OrderLineGroup[] {
  const children = new Map<string, OrderItem[]>();
  for (const i of items) {
    if (i.parentItemId) children.set(i.parentItemId, [...(children.get(i.parentItemId) ?? []), i]);
  }
  return items
    .filter((i) => !i.parentItemId)
    .map((item) => ({ item, addOns: (children.get(item.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)) }));
}
