import { env } from '../lib/env';
import { prisma } from '../lib/prisma';
import { bangkokDateString, shiftDateValue } from '../lib/time';
import { DELIVERY_PLATFORM_LABEL, type DeliveryPlatform } from '../lib/deliveryPlatforms';
import { appLink, pushText } from './line';
import type { OrderDto } from './orders';

/**
 * *** PAUSED since 2026-12-15 (switch LINE_KITCHEN_PUSH, default off). Kept whole on purpose: it will be reworked with the
 * LINE Official Account customer-ordering / marketing project. ***
 *
 * LINE message to the kitchen when an order that needs the kitchen comes in. It exists because a web page cannot
 * alert anyone whose phone is in a pocket: the message only has to pull a cook into /liff/orders, so it is short plain text.
 *
 *  - Who: staff on today's shift as LINE_COOK who have clocked in and not clocked out (and have a LINE account linked).
 *    If nobody qualifies it goes to today's HeadShift, who is always there.
 *  - What: only the kitchen items of the order (a Coke in the same bill is not mentioned). Orders with nothing to cook
 *    never get here.
 *  - Merging: the first order is sent at once; orders arriving within LINE_BATCH_SECONDS (60) of the last message are
 *    merged into one message when that time is up. The merge queue lives in memory: a restart in those seconds loses
 *    the merged message (never the orders, which are on the kitchen screen).
 *  - A LINE problem never fails an order: errors are logged and swallowed. Without LINE_CHANNEL_ACCESS_TOKEN the
 *    message is printed to the server console (demo mode).
 */

interface Recipients {
  lineUserIds: string[];
  /** true when nobody was clocked in and the HeadShift was used instead */
  fallback: boolean;
}

/** Clocked-in LINE_COOK staff of today, else the HeadShift of today. */
export async function kitchenRecipients(now: Date = new Date()): Promise<Recipients> {
  const today = shiftDateValue(bangkokDateString(now));
  const cooks = await prisma.attendanceLog.findMany({
    where: {
      clockOutAt: null,
      status: { not: 'REJECTED' },
      shift: { shiftDate: today, duty: 'LINE_COOK' },
      staff: { isActive: true, lineUserId: { not: null } },
    },
    select: { staff: { select: { lineUserId: true } } },
  });
  const ids = [...new Set(cooks.map((c) => c.staff.lineUserId).filter((id): id is string => !!id))];
  if (ids.length) return { lineUserIds: ids, fallback: false };

  const head = await prisma.shift.findFirst({
    where: { shiftDate: today, isHeadShift: true, staff: { isActive: true, lineUserId: { not: null } } },
    select: { staff: { select: { lineUserId: true } } },
  });
  return { lineUserIds: head?.staff.lineUserId ? [head.staff.lineUserId] : [], fallback: true };
}

const MAX_LINES = 6;

/** "2× Margherita (Medium tray) + Extra Mozzarella" for each kitchen line of the order. */
function kitchenLines(order: OrderDto): string[] {
  const addOns = new Map<string, string[]>();
  for (const i of order.items) if (i.parentItemId) addOns.set(i.parentItemId, [...(addOns.get(i.parentItemId) ?? []), i.name]);
  const lines = order.items
    .filter((i) => !i.parentItemId && i.needsKitchen)
    .map((i) => `${i.quantity}× ${i.name}${addOns.get(i.id)?.length ? ` + ${addOns.get(i.id)!.join(' + ')}` : ''}${i.note ? ` [${i.note}]` : ''}`);
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `+${lines.length - MAX_LINES} more`] : lines;
}

/** "Delivery · Grab · GF-4821" for a Delivery order (which app and its order code), nothing otherwise. */
function deliveryLine(order: OrderDto): string[] {
  if (order.paymentMethod !== 'DELIVERY') return [];
  const label = DELIVERY_PLATFORM_LABEL[order.deliveryPlatform as DeliveryPlatform] ?? order.deliveryPlatform;
  return [['Delivery', label, order.externalOrderRef].filter(Boolean).join(' · ')];
}

/** The text of one message: a single order with its kitchen items, or several orders merged. Pure, for tests. */
export function buildKitchenMessage(orders: OrderDto[], fallback: boolean): string {
  const head =
    orders.length === 1
      ? [
          `New order ${orders[0].orderNumber}${orders[0].billOrderNumber ? ` (added to bill ${orders[0].billOrderNumber})` : ''}`,
          ...deliveryLine(orders[0]),
          ...kitchenLines(orders[0]),
        ]
      : [
          `${orders.length} new orders: ${orders.slice(0, MAX_LINES).map((o) => o.orderNumber).join(', ')}${orders.length > MAX_LINES ? ` +${orders.length - MAX_LINES} more` : ''}`,
        ];
  const note = fallback ? ['No kitchen staff are clocked in: sent to the head of shift.'] : [];
  return [...head, ...note, `Open: ${appLink('/liff/orders')}`].join('\n');
}

async function deliver(orders: OrderDto[]) {
  try {
    const r = await kitchenRecipients();
    if (!r.lineUserIds.length) {
      console.warn(`[LINE] nobody to notify for ${orders.map((o) => o.orderNumber).join(', ')} (no clocked-in cook or head of shift with a linked LINE account)`);
      return;
    }
    const text = buildKitchenMessage(orders, r.fallback);
    await Promise.all(r.lineUserIds.map((id) => pushText(id, text)));
  } catch (err) {
    console.error('[LINE] kitchen notification failed', err);
  }
}

let windowTimer: ReturnType<typeof setTimeout> | undefined;
let queue: OrderDto[] = [];

function openWindow() {
  if (env.lineBatchMs <= 0) return; // merging off: every order is sent at once
  windowTimer = setTimeout(() => {
    windowTimer = undefined;
    const batch = queue;
    queue = [];
    if (batch.length) {
      void deliver(batch);
      openWindow(); // a steady stream is sent as at most one message per window
    }
  }, env.lineBatchMs);
  windowTimer.unref?.();
}

/** Call for every new order. Does nothing for an order with nothing to cook. Never throws, never waits for LINE. */
export function notifyKitchenOfOrder(order: OrderDto): void {
  // PAUSED (LINE_KITCHEN_PUSH, default off): see env.ts. The kitchen still gets every order on /liff/orders (chime + banner).
  if (!env.lineKitchenPush) return;
  if (!order.needsKitchen) return;
  if (windowTimer) {
    queue.push(order);
    return;
  }
  void deliver([order]);
  openWindow();
}
