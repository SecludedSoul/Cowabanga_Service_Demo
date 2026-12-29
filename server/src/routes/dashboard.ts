import { Prisma, type IngredientType, type PaymentMethod } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { toCsv } from '../lib/csv';
import { prisma } from '../lib/prisma';
import { HttpError } from '../lib/http';
import { addDays, bangkokDateString, bangkokDayRange, bangkokDaysUntil, shiftDateValue } from '../lib/time';
import { tracksExpiry } from '../lib/stockTypes';
import { DELIVERY_PLATFORMS, DELIVERY_PLATFORM_LABEL, type DeliveryPlatform } from '../lib/deliveryPlatforms';
import { requireRole, verifyToken } from '../middleware/auth';
import { backupStatus } from '../services/backupStatus';

export const dashboardRouter = Router();
dashboardRouter.use(verifyToken, requireRole(['OWNER', 'MANAGER']));

// GET /api/dashboard/backup — when the daily database backup last succeeded.
dashboardRouter.get('/backup', async (_req, res) => {
  res.json(await backupStatus());
});

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', weekday: 'long' });
const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * Orders of one bill count as one: items added later to a Pay Later bill are their own order (billOrderId -> the bill's
 * first order), but the customer paid one bill. Sales amounts are unaffected (each order carries its own total).
 */
const billKey = (o: { id: string; billOrderId: string | null }) => o.billOrderId ?? o.id;
const billsIn = (rows: Array<{ id: string; billOrderId: string | null }>) => new Set(rows.map(billKey)).size;
const sumOf = (rows: Array<{ totalAmount: Prisma.Decimal }>) => rows.reduce((s, r) => s.add(r.totalAmount), new Prisma.Decimal(0)).toNumber();

type SaleRow = { id: string; billOrderId: string | null; paymentMethod: PaymentMethod; deliveryPlatform: string | null; totalAmount: Prisma.Decimal };

/**
 * Sales rows by paid time (Bangkok day), VOID and REJECTED never count:
 *  - orders paid in one go, by their paid_at;
 *  - bills paid in parts (Split pay): every part by its own time and method, one row per order it paid for, so a bill
 *    paid by card and cash shows in both methods. Their orders (method SPLIT, or still UNPAID while parts are missing)
 *    are not counted a second time.
 */
async function paidBetween(start: Date, end: Date): Promise<SaleRow[]> {
  const [orders, parts] = await Promise.all([
    prisma.order.findMany({
      where: { paymentStatus: 'PAID', paymentMethod: { not: 'SPLIT' }, orderStatus: { not: 'REJECTED' }, paidAt: { gte: start, lt: end } },
      select: { id: true, billOrderId: true, paymentMethod: true, deliveryPlatform: true, totalAmount: true },
    }),
    prisma.paymentItem.findMany({
      where: { payment: { paidAt: { gte: start, lt: end } }, orderItem: { order: { paymentStatus: { not: 'VOID' }, orderStatus: { not: 'REJECTED' } } } },
      select: { amount: true, paymentId: true, payment: { select: { method: true } }, orderItem: { select: { order: { select: { id: true, billOrderId: true } } } } },
    }),
  ]);
  const split = new Map<string, SaleRow>();
  for (const pi of parts) {
    const o = pi.orderItem.order;
    const key = `${pi.paymentId}:${o.id}`;
    const row = split.get(key) ?? { id: o.id, billOrderId: o.billOrderId, paymentMethod: pi.payment.method, deliveryPlatform: null, totalAmount: new Prisma.Decimal(0) };
    row.totalAmount = row.totalAmount.add(pi.amount);
    split.set(key, row);
  }
  return [...orders, ...split.values()];
}

/** Sum of paid sales and the number of paid bills. */
async function salesBetween(start: Date, end: Date) {
  const rows = await paidBetween(start, end);
  return { total: sumOf(rows), count: billsIn(rows), rows };
}

/** 'YYYY-MM-DD' that is a real calendar day (rejects 2026-02-31). */
const dayString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s, 'Not a real date');

/** A day that is not in the future (Bangkok). */
function pastOrToday(s: string): string {
  if (s > bangkokDateString()) throw new HttpError(400, 'That date is in the future');
  return s;
}

// GET /api/dashboard/summary[?date=YYYY-MM-DD]  (no date = today, live; a past date = that Bangkok day, read-only history)
dashboardRouter.get('/summary', async (req, res) => {
  const now = new Date();
  const { date: asked } = z.object({ date: dayString.optional() }).parse(req.query);
  const viewDate = asked ? pastOrToday(asked) : bangkokDateString(now);
  const isToday = viewDate === bangkokDateString(now);
  const viewInstant = isToday ? now : new Date(`${viewDate}T12:00:00+07:00`);
  const { start, end } = bangkokDayRange(viewInstant);
  const lastWeek = bangkokDayRange(new Date(viewInstant.getTime() - 7 * DAY_MS));
  const todayDate = shiftDateValue(viewDate);

  const [sales, lastWeekSales, ordersMade, topRows, ingredients, shifts, audit] = await Promise.all([
    salesBetween(start, end),
    salesBetween(lastWeek.start, lastWeek.end),
    prisma.order.findMany({ where: { createdAt: { gte: start, lt: end }, paymentStatus: { not: 'VOID' }, orderStatus: { not: 'REJECTED' } }, select: { id: true, billOrderId: true } }),
    prisma.orderItem.findMany({
      where: { order: { paymentStatus: { not: 'VOID' }, orderStatus: { not: 'REJECTED' }, createdAt: { gte: start, lt: end } }, menuItem: { category: 'SIGNATURE_PIZZA' } },
      select: { menuItemId: true, size: true, halfAMenuItemId: true, halfBMenuItemId: true, quantity: true, lineTotal: true },
    }),
    prisma.ingredient.findMany({
      where: { isActive: true },
      include: { batches: { where: { status: 'ACTIVE', remainingQuantity: { gt: 0 } }, orderBy: { expiresAt: 'asc' } } },
    }),
    // the shared counter (POS) login is not a person on a shift
    prisma.shift.findMany({ where: { shiftDate: todayDate, staff: { role: { not: 'CASHIER' } } }, include: { attendanceLog: true } }),
    // today: the latest entries; a past day: what was logged on that day
    prisma.auditLog.findMany({
      where: isToday ? undefined : { createdAt: { gte: start, lt: end } },
      orderBy: { createdAt: 'desc' },
      take: isToday ? 12 : 60,
      include: { actor: { select: { displayName: true } } },
    }),
  ]);

  // --- top pizzas: per flavour. A Half & Half line counts half a pizza (and half its revenue) to each of its two flavours.
  const tally = new Map<string, { quantity: number; revenue: number }>();
  const credit = (menuItemId: string, quantity: number, revenue: number) => {
    const t = tally.get(menuItemId) ?? { quantity: 0, revenue: 0 };
    t.quantity += quantity;
    t.revenue += revenue;
    tally.set(menuItemId, t);
  };
  // A slice is a fraction of a pie, so count it by its portion factor (default 1/8) to keep "pies sold" honest.
  const sliceFactors = await prisma.menuItemSize.findMany({ where: { size: 'SLICE' }, select: { menuItemId: true, portionFactor: true } });
  const sliceOf = new Map(sliceFactors.map((s) => [s.menuItemId, s.portionFactor.toNumber()]));
  for (const r of topRows) {
    const revenue = r.lineTotal.toNumber();
    if (r.halfAMenuItemId && r.halfBMenuItemId) {
      credit(r.halfAMenuItemId, r.quantity / 2, revenue / 2);
      credit(r.halfBMenuItemId, r.quantity / 2, revenue / 2);
    } else {
      credit(r.menuItemId, r.size === 'SLICE' ? r.quantity * (sliceOf.get(r.menuItemId) ?? 0.125) : r.quantity, revenue);
    }
  }
  const topIds = [...tally.entries()].sort(([, a], [, b]) => b.quantity - a.quantity).slice(0, 5);
  const menuNames = await prisma.menuItem.findMany({ where: { id: { in: topIds.map(([id]) => id) } }, select: { id: true, name: true } });
  const nameOf = new Map(menuNames.map((m) => [m.id, m.name]));
  const topPizzas = topIds.map(([id, t]) => ({ name: nameOf.get(id) ?? 'Unknown', quantity: Math.round(t.quantity * 100) / 100, revenue: Math.round(t.revenue * 100) / 100 }));

  // --- payment mix (always all four methods, so the chart's series never change). "orders" counts bills; a bill paid in
  // parts with two methods counts once under each.
  const paymentMix = (['PROMPTPAY', 'CARD', 'CASH', 'DELIVERY'] as const).map((method) => {
    const rows = sales.rows.filter((r) => r.paymentMethod === method);
    return { method, amount: sumOf(rows), orders: billsIn(rows) };
  });

  // Delivery sales split by platform (null = a Delivery order made before platforms were recorded).
  // Always all platforms in a fixed order, plus "not recorded" only when there is such an order.
  const deliveryRows = sales.rows.filter((r) => r.paymentMethod === 'DELIVERY');
  const deliveryByPlatform = new Map(
    [...new Set(deliveryRows.map((r) => r.deliveryPlatform))].map((p) => {
      const rows = deliveryRows.filter((r) => r.deliveryPlatform === p);
      return [p, { amount: sumOf(rows), orders: billsIn(rows) }] as const;
    }),
  );
  const deliveryBreakdown = [...DELIVERY_PLATFORMS, ...(deliveryByPlatform.has(null) ? [null] : [])].map((code) => ({
    platform: code,
    label: code ? DELIVERY_PLATFORM_LABEL[code] : 'Not recorded',
    amount: deliveryByPlatform.get(code)?.amount ?? 0,
    orders: deliveryByPlatform.get(code)?.orders ?? 0,
  }));

  // --- inventory alerts: low stock (on hand < threshold) and expiring (within the ingredient's alert window)
  const alerts: Array<{ ingredient: string; type: IngredientType; unit: string; onHand: number; threshold: number; kind: 'LOW_STOCK' | 'EXPIRING'; daysLeft: number | null }> = [];
  for (const ing of ingredients) {
    const onHand = ing.batches.reduce((s, b) => s + b.remainingQuantity.toNumber(), 0);
    const threshold = ing.minStockThreshold.toNumber();
    // Supplies never expire; batches without an expiry date are ignored (they sort last).
    const soonest = tracksExpiry(ing.type) ? ing.batches.find((b) => b.expiresAt) : undefined;
    const daysLeft = soonest?.expiresAt ? bangkokDaysUntil(soonest.expiresAt, now) : null;
    if (daysLeft !== null && daysLeft <= ing.alertBeforeExpiryDays) {
      alerts.push({ ingredient: ing.name, type: ing.type, unit: ing.unit, onHand, threshold, kind: 'EXPIRING', daysLeft });
    }
    if (onHand < threshold) {
      alerts.push({ ingredient: ing.name, type: ing.type, unit: ing.unit, onHand, threshold, kind: 'LOW_STOCK', daysLeft });
    }
  }
  // Stock levels and expiry are the situation right now, so they say nothing about a past day: shown for today only.
  if (!isToday) alerts.length = 0;
  alerts.sort((a, b) => (a.kind === b.kind ? a.ingredient.localeCompare(b.ingredient) : a.kind === 'EXPIRING' ? -1 : 1));

  // --- staff on shift
  const staff = {
    scheduled: shifts.length,
    clockedIn: shifts.filter((s) => s.attendanceLog).length,
    verified: shifts.filter((s) => s.attendanceLog?.status === 'VERIFIED').length,
    pending: shifts.filter((s) => s.attendanceLog?.status === 'PENDING').length,
  };

  // --- audit feed: resolve who/what each entry is about
  const attendanceIds = audit.filter((a) => a.entityType === 'AttendanceLog').map((a) => a.entityId);
  const attendance = await prisma.attendanceLog.findMany({
    where: { id: { in: attendanceIds } },
    include: { staff: { select: { displayName: true } }, shift: { select: { isHeadShift: true, duty: true } } },
  });
  const attById = new Map(attendance.map((a) => [a.id, a]));

  const feed = audit.map((a) => {
    const meta = (a.metadata ?? {}) as Record<string, unknown>;
    const att = attById.get(a.entityId);
    let title = a.entityType;
    let detail = a.reason ?? '';
    if (a.action === 'SHIFT_VERIFY' || a.action === 'SHIFT_REJECT') {
      title = att?.staff.displayName ?? 'Staff';
      detail = `${a.action === 'SHIFT_VERIFY' ? 'Clock-in verified' : 'Clock-in rejected'} by ${a.actor.displayName}${att ? ` · ${hhmm.format(att.clockInAt)} BKK` : ''}`;
    } else if (a.action === 'VOID_ORDER') {
      title = `Order #${String(meta.orderNumber ?? '')} (${String(meta.totalAmount ?? '')} THB)`;
      detail = `Voided by ${a.actor.displayName}${a.reason ? ` · ${a.reason}` : ''}${meta.stockReturned === true ? ' · stock returned' : meta.stockReturned === false ? ' · stock not returned' : ''}`;
    } else if (a.action === 'REJECT_ORDER' || a.action === 'REJECT_CONFIRM' || a.action === 'REJECT_RETURN') {
      title = `Order #${String(meta.orderNumber ?? '')}${meta.totalAmount ? ` (${String(meta.totalAmount)} THB)` : ''}`;
      const what = a.action === 'REJECT_ORDER' ? 'Rejected by the kitchen' : a.action === 'REJECT_CONFIRM' ? 'Rejection confirmed' : 'Rejection sent back to the kitchen';
      detail = `${what}: ${a.actor.displayName}${a.reason ? ` · ${a.reason}` : ''}`;
    } else if (a.action === 'MANUAL_STOCK_ADJUST') {
      title = `${String(meta.ingredient ?? 'Stock')} (${Number(meta.delta) > 0 ? '+' : ''}${String(meta.delta ?? '')} ${String(meta.unit ?? '')})`;
      detail = `Adjusted by ${a.actor.displayName}${a.reason ? ` · ${a.reason}` : ''}`;
    } else if (a.action === 'STAFF_UPDATE') {
      title = `Staff: ${String(meta.displayName ?? (meta.after as { displayName?: string } | undefined)?.displayName ?? 'account')}`;
      detail = `${a.actor.displayName}${a.reason ? ` · ${a.reason}` : ''}`;
    } else if (a.action === 'MENU_UPDATE' || a.action === 'RECIPE_UPDATE') {
      title = a.action === 'MENU_UPDATE' ? 'Menu updated' : 'Recipe / ingredient updated';
      detail = `${a.actor.displayName}${a.reason ? ` · ${a.reason}` : ''}`;
    }
    return { id: a.id, action: a.action, title, detail, createdAt: a.createdAt };
  });

  const lastWeekday = WEEKDAY.format(lastWeek.start);
  res.json({
    generatedAt: now,
    viewDate,
    isToday,
    kpis: {
      salesToday: sales.total,
      paidOrders: sales.count,
      totalOrders: billsIn(ordersMade),
      avgTicket: sales.count ? Math.round(sales.total / sales.count) : 0,
      vsLastWeekPct: lastWeekSales.total > 0 ? Math.round(((sales.total - lastWeekSales.total) / lastWeekSales.total) * 1000) / 10 : null,
      vsLastWeekLabel: isToday ? `vs last ${lastWeekday}` : `vs the ${lastWeekday} before`,
      alertCount: alerts.length,
      expiringCount: alerts.filter((a) => a.kind === 'EXPIRING').length,
      lowStockCount: alerts.filter((a) => a.kind === 'LOW_STOCK').length,
    },
    staff,
    paymentMix,
    deliveryBreakdown,
    topPizzas,
    alerts,
    feed,
  });
});

/** Orders created in [start, end), as CSV rows (one per order). */
async function orderRows(start: Date, end: Date, withDate: boolean) {
  const orders = await prisma.order.findMany({
    where: { createdAt: { gte: start, lt: end } },
    include: {
      items: { include: { paymentItems: { select: { amount: true, payment: { select: { id: true, method: true, paidAt: true, billOrderId: true } } } } } },
      cashier: { select: { displayName: true } },
      billOrder: { select: { orderNumber: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' });
  return orders.map((o) => [
    ...(withDate ? [dayOf.format(o.createdAt)] : []),
    o.orderNumber,
    hhmm.format(o.createdAt),
    o.cashier.displayName,
    o.items.map((i) => `${i.quantity}x ${i.menuNameSnapshot}${i.note ? ` [${i.note}]` : ''}`).join('; '),
    // An unpaid Pay Later order has no method yet (the POS stores CASH as a placeholder until "Mark paid").
    o.paymentStatus === 'UNPAID' && o.paymentMethod !== 'DELIVERY' ? 'PAY LATER' : o.paymentMethod,
    o.paymentStatus,
    o.orderStatus,
    o.totalAmount.toFixed(2),
    o.voidReason ?? '',
    o.deliveryPlatform ? DELIVERY_PLATFORM_LABEL[o.deliveryPlatform as DeliveryPlatform] ?? o.deliveryPlatform : '',
    o.externalOrderRef ?? '',
    o.subtotal.toFixed(2),
    o.billOrder?.orderNumber ?? '',
    splitSummary(o.items),
  ]);
}

/** Split pay: what this order's lines were paid with, per part ("Card 439.00; Cash 289.00"), in the order they were paid. */
function splitSummary(items: Array<{ paymentItems: Array<{ amount: Prisma.Decimal; payment: { id: string; method: PaymentMethod; paidAt: Date } }> }>) {
  const parts = new Map<string, { method: PaymentMethod; paidAt: Date; amount: Prisma.Decimal }>();
  for (const pi of items.flatMap((i) => i.paymentItems)) {
    const p = parts.get(pi.payment.id) ?? { method: pi.payment.method, paidAt: pi.payment.paidAt, amount: new Prisma.Decimal(0) };
    p.amount = p.amount.add(pi.amount);
    parts.set(pi.payment.id, p);
  }
  return [...parts.values()]
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime())
    .map((p) => `${p.method} ${p.amount.toFixed(2)}`)
    .join('; ');
}
const CSV_HEAD = ['Order', 'Time (BKK)', 'Cashier', 'Items', 'Method', 'Payment', 'Status', 'Total THB', 'Void reason', 'Delivery platform', 'App order code', 'Menu price THB', 'Added to bill', 'Split pay'];

// GET /api/dashboard/daily.csv?date=YYYY-MM-DD — one row per order for the Bangkok day (no date = today)
dashboardRouter.get('/daily.csv', async (req, res) => {
  const { date: asked } = z.object({ date: dayString.optional() }).parse(req.query);
  const date = asked ? pastOrToday(asked) : bangkokDateString(); // evaluated per request, not once at server start
  const { start, end } = bangkokDayRange(new Date(`${date}T12:00:00+07:00`));
  const rows = await orderRows(start, end, false);
  res
    .set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="daily_${date}.csv"` })
    .send(toCsv(CSV_HEAD, rows));
});

const MAX_RANGE_DAYS = 366;
// GET /api/dashboard/range.csv?from=YYYY-MM-DD&to=YYYY-MM-DD — every order of the days from..to inclusive (Bangkok), with a Date column
dashboardRouter.get('/range.csv', async (req, res) => {
  const q = z.object({ from: dayString, to: dayString }).parse(req.query);
  const from = pastOrToday(q.from);
  const to = pastOrToday(q.to);
  if (from > to) throw new HttpError(400, 'The start date is after the end date');
  let days = 1;
  for (let d = from; d < to && days <= MAX_RANGE_DAYS; d = addDays(d, 1)) days++;
  if (days > MAX_RANGE_DAYS) throw new HttpError(400, `Choose at most ${MAX_RANGE_DAYS} days at a time`);
  const start = bangkokDayRange(new Date(`${from}T12:00:00+07:00`)).start;
  const end = bangkokDayRange(new Date(`${to}T12:00:00+07:00`)).end;
  const rows = await orderRows(start, end, true);
  res
    .set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="orders_${from}_to_${to}.csv"` })
    .send(toCsv(['Date', ...CSV_HEAD], rows));
});
