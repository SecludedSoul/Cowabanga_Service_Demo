import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { Order, PaymentMethod, PizzaSize } from '@prisma/client';
import { normalizeLineNote, normalizeOrderRef, platformForPayment, requireAppTotal } from '../lib/deliveryPlatforms';
import { env } from '../lib/env';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { SIZE_LABEL } from '../lib/sizes';
import { bangkokDateString, shiftDateValue } from '../lib/time';
import { COUNTER_REJECT_RESOLUTIONS, KITCHEN_REJECT_REASONS, type CounterRejectResolution, type KitchenRejectReason } from '../lib/rejectReasons';
import { deductStockFifo, restoreOrderStock, type StockWarning } from './fifo';
import { notifyKitchenOfOrder } from './kitchenNotify';
import { printKitchenTicket, printReceiptAfterPayment, printSplitReceipt } from './printing';
import { broadcast } from './sse';

const orderInclude = {
  // paymentItems: what split pay already paid of each line (empty unless the bill is being paid in parts).
  items: { orderBy: { menuNameSnapshot: 'asc' }, include: { paymentItems: { select: { quantity: true, amount: true } } } },
  cashier: { select: { displayName: true } },
  kitchenAcceptedBy: { select: { displayName: true } },
  rejectedBy: { select: { displayName: true } },
  rejectConfirmedBy: { select: { displayName: true } },
  billOrder: { select: { orderNumber: true } },
  // Split pay parts of the bill (only on the bill's first order).
  payments: { orderBy: { paidAt: 'asc' }, select: { id: true, method: true, amount: true, paidAt: true, cashier: { select: { displayName: true } } } },
} satisfies Prisma.OrderInclude;

type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

const paidQuantityOf = (i: { paymentItems: Array<{ quantity: number }> }) => i.paymentItems.reduce((s, p) => s + p.quantity, 0);

/** JSON shape sent to clients (Decimals -> numbers). */
export function toOrderDto(o: OrderWithRelations) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    orderStatus: o.orderStatus,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    // Which platform a DELIVERY order came from (null for other methods and for Delivery orders made before this existed).
    deliveryPlatform: o.deliveryPlatform,
    // The order code from the delivery app (Delivery orders only, optional).
    externalOrderRef: o.externalOrderRef,
    // "Add to bill": this order was added later to the unpaid bill that starts with billOrderNumber (null for a normal order).
    billOrderId: o.billOrderId,
    billOrderNumber: o.billOrder?.orderNumber ?? null,
    // For a Delivery order totalAmount is the price typed from the app and subtotal the menu price; otherwise they are equal.
    subtotal: o.subtotal.toNumber(),
    totalAmount: o.totalAmount.toNumber(),
    // false = nothing in this order is made in the kitchen (e.g. only water): it skips the kitchen screen.
    needsKitchen: o.items.some((i) => i.needsKitchen),
    cashierName: o.cashier.displayName,
    kitchenAcceptedByName: o.kitchenAcceptedBy?.displayName ?? null,
    voidReason: o.voidReason,
    // Reject flow (all null/empty for a normal order). Codes, plus the people and times, so screens can show the whole story.
    statusBeforeReject: o.statusBeforeReject,
    rejectReasons: o.rejectReasons ?? [],
    rejectNote: o.rejectNote,
    rejectedByName: o.rejectedBy?.displayName ?? null,
    rejectedAt: o.rejectedAt,
    rejectResolution: o.rejectResolution,
    rejectResolutionNote: o.rejectResolutionNote,
    rejectConfirmedByName: o.rejectConfirmedBy?.displayName ?? null,
    rejectConfirmedAt: o.rejectConfirmedAt,
    paidAt: o.paidAt,
    // Split pay: what has been paid of this order so far (0 for an order paid in one go or not paid yet).
    paidAmount: o.items.reduce((s, i) => s + i.paymentItems.reduce((t, p) => t + p.amount.toNumber(), 0), 0),
    // Split pay parts of the bill, on the bill's first order only (part = 1, 2, 3 … in the order they were paid).
    payments: o.payments.map((p, n) => ({ id: p.id, part: n + 1, method: p.method, amount: p.amount.toNumber(), paidAt: p.paidAt, cashierName: p.cashier.displayName })),
    voidedAt: o.voidedAt,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    items: o.items.map((i) => ({
      id: i.id,
      menuItemId: i.menuItemId,
      parentItemId: i.parentItemId,
      needsKitchen: i.needsKitchen,
      name: i.menuNameSnapshot,
      // The cashier's remark for this line (null = none), shown on the kitchen ticket.
      note: i.note,
      size: i.size,
      unitPrice: i.unitPriceSnapshot.toNumber(),
      quantity: i.quantity,
      lineTotal: i.lineTotal.toNumber(),
      // Split pay: how many of this line are already paid (0..quantity).
      paidQuantity: paidQuantityOf(i),
    })),
  };
}

export type OrderDto = ReturnType<typeof toOrderDto>;

async function loadOrderDto(id: string): Promise<OrderDto> {
  const order = await prisma.order.findUnique({ where: { id }, include: orderInclude });
  if (!order) throw new HttpError(404, 'Order not found');
  return toOrderDto(order);
}

function publish(order: OrderDto, event: 'order.created' | 'order.updated') {
  broadcast(event, order);
}

const ORDER_NUMBER_PREFIX = 'CB-';
const ORDER_NUMBER_START = 1001;

async function nextOrderNumber(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ n: number | null }>>`
    SELECT MAX(CAST(SUBSTRING(order_number FROM 4) AS INTEGER)) AS n
    FROM orders
    WHERE order_number ~ '^CB-[0-9]+$'`;
  const next = (rows[0]?.n ?? ORDER_NUMBER_START - 1) + 1;
  return `${ORDER_NUMBER_PREFIX}${next}`;
}

export interface CreateOrderLineInput {
  menuItemId: string;
  quantity: number;
  /** Required for menu items sold in sizes, rejected for the others. */
  size?: PizzaSize;
  /** Half & Half only: the two flavours (menu item ids). */
  halves?: [string, string];
  /** Add-ons ticked for this pizza (menu items of category ADD_ON), one of each per pizza. */
  addOns?: string[];
  /** Remark for the kitchen, e.g. "less cheese". */
  note?: string | null;
}

export interface CreateOrderInput {
  items: CreateOrderLineInput[];
  paymentMethod: PaymentMethod;
  /** Required when paymentMethod is DELIVERY (GRAB / LINEMAN / SHOPEEFOOD); ignored otherwise. */
  deliveryPlatform?: string | null;
  /** Required when paymentMethod is DELIVERY: the price shown in the delivery app. It becomes the order total. */
  deliveryTotal?: number | null;
  /** Delivery only, optional: the order code from the delivery app. */
  externalOrderRef?: string | null;
  payNow: boolean;
}

type MenuWithSizes = Prisma.MenuItemGetPayload<{ include: { sizes: true } }>;

interface PricedLine {
  menu: MenuWithSizes;
  size: PizzaSize | null;
  /** Half & Half flavours, ordered by name so the same pair always gives the same line. */
  halves: [MenuWithSizes, MenuWithSizes] | null;
  unitPrice: Prisma.Decimal;
  /** Ticked add-ons, ordered by name. Each becomes its own priced, stock-deducting row under this pizza. */
  addOns: MenuWithSizes[];
  name: string;
  /** Per ordered unit: which menu item's recipe to deduct, and what fraction of it. */
  portions: Array<{ menuItemId: string; factor: Prisma.Decimal }>;
}

const HALF = new Prisma.Decimal(0.5);
const activeSizeRow = (m: MenuWithSizes, size: PizzaSize) => m.sizes.find((s) => s.size === size && s.isActive);
const isSized = (m: MenuWithSizes) => m.sizes.some((s) => s.isActive);

/** Resolve the ticked add-ons of a pizza line: active ADD_ON items, no duplicates, pizzas only. */
function resolveAddOns(line: CreateOrderLineInput, menu: MenuWithSizes, byId: Map<string, MenuWithSizes>): MenuWithSizes[] {
  const ids = line.addOns ?? [];
  if (ids.length === 0) return [];
  if (menu.category !== 'SIGNATURE_PIZZA') throw new HttpError(400, `${menu.name} cannot have add-ons`);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, `${menu.name}: an add-on was chosen twice`);
  return ids
    .map((id) => {
      const a = byId.get(id);
      if (!a?.isActive || a.category !== 'ADD_ON') throw new HttpError(400, `${menu.name}: an add-on is unavailable`);
      return a;
    })
    .sort((x, y) => x.name.localeCompare(y.name));
}

/** Validate one requested line against the catalogue and price it from the database. */
function priceLine(line: CreateOrderLineInput, byId: Map<string, MenuWithSizes>): PricedLine {
  const menu = byId.get(line.menuItemId);
  if (!menu?.isActive) throw new HttpError(400, menu ? `${menu.name} is no longer on the menu: remove it from the order` : 'An item in the order is no longer on the menu: remove it');
  const addOns = resolveAddOns(line, menu, byId);

  if (menu.isHalfHalf) {
    if (!line.size) throw new HttpError(400, `${menu.name}: choose a size`);
    if (!line.halves) throw new HttpError(400, `${menu.name}: choose the two flavours`);
    if (line.halves[0] === line.halves[1]) throw new HttpError(400, `${menu.name}: pick two different flavours (order a whole pizza instead)`);
    const row = activeSizeRow(menu, line.size);
    if (!row) throw new HttpError(400, `${menu.name} is not sold as ${SIZE_LABEL[line.size]}`);

    const flavours = line.halves.map((id) => {
      const f = byId.get(id);
      if (!f?.isActive || f.isHalfHalf || f.category !== 'SIGNATURE_PIZZA') throw new HttpError(400, `${menu.name}: a chosen flavour is unavailable`);
      const fRow = activeSizeRow(f, line.size!);
      if (!fRow) throw new HttpError(400, `${menu.name}: ${f.name} is not sold as ${SIZE_LABEL[line.size!]}`);
      return { menu: f, row: fRow };
    });
    flavours.sort((a, b) => a.menu.name.localeCompare(b.menu.name));
    const [a, b] = flavours;
    return {
      menu,
      size: line.size,
      halves: [a.menu, b.menu],
      addOns,
      unitPrice: row.price,
      name: `${menu.name} (${SIZE_LABEL[line.size]}): ${a.menu.name} + ${b.menu.name}`,
      portions: flavours.map((f) => ({ menuItemId: f.menu.id, factor: f.row.portionFactor.mul(HALF) })),
    };
  }

  if (line.halves) throw new HttpError(400, `${menu.name} cannot be split into halves`);

  if (isSized(menu)) {
    if (!line.size) throw new HttpError(400, `${menu.name}: choose a size`);
    const row = activeSizeRow(menu, line.size);
    if (!row) throw new HttpError(400, `${menu.name} is not sold as ${SIZE_LABEL[line.size]}`);
    return {
      menu,
      size: line.size,
      halves: null,
      addOns,
      unitPrice: row.price,
      name: `${menu.name} (${SIZE_LABEL[line.size]})`,
      portions: [{ menuItemId: menu.id, factor: row.portionFactor }],
    };
  }

  if (line.size) throw new HttpError(400, `${menu.name} is not sold in sizes`);
  return { menu, size: null, halves: null, addOns, unitPrice: menu.price, name: menu.name, portions: [{ menuItemId: menu.id, factor: new Prisma.Decimal(1) }] };
}

// ---- Add to bill ------------------------------------------------------------------------------------------------
// A Pay Later customer orders more. The new items become their own order (own kitchen ticket with only the new items,
// own stock deduction, own reject flow) that points at the bill's first order (`billOrderId`). The bill is paid once:
// paying any order of the bill pays all of them (markPaid). Delivery bills are excluded: their price is typed from the app.

type BillHeadState = Pick<Order, 'orderNumber' | 'paymentStatus' | 'paymentMethod' | 'orderStatus' | 'billOrderId'>;

/** Why items cannot be added to this bill now, or null when they can. */
function billClosedReason(head: BillHeadState): string | null {
  if (head.billOrderId) return 'Add the items to the first order of the bill';
  if (head.paymentStatus === 'VOID' || head.orderStatus === 'CANCELLED') return `#${head.orderNumber} was voided: start a new order instead`;
  if (head.paymentStatus === 'PAID') return `#${head.orderNumber} is already paid: start a new order instead`;
  if (head.paymentMethod === 'DELIVERY') return 'A Delivery order cannot take more items (its price comes from the app): start a new Delivery order';
  if (head.orderStatus === 'REJECT_PENDING' || head.orderStatus === 'REJECTED') return `#${head.orderNumber} was rejected by the kitchen: confirm or send it back first`;
  return null;
}

/** POST /orders/:id/add — new items for an unpaid Pay Later bill (the id may be any order of the bill). */
export async function addToBill(orderId: string, items: CreateOrderLineInput[], cashierId: string) {
  const picked = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, billOrderId: true } });
  if (!picked) throw new HttpError(404, 'Order not found');
  const headId = picked.billOrderId ?? picked.id;
  const head = await prisma.order.findUnique({ where: { id: headId } });
  if (!head) throw new HttpError(404, 'Order not found');
  const closed = billClosedReason(head);
  if (closed) throw new HttpError(409, closed);
  // Same payment method as the bill, unpaid: it is paid together with the bill. Checked again under a lock in createOrder.
  return createOrder({ items, paymentMethod: head.paymentMethod, payNow: false }, cashierId, headId);
}

/**
 * Confirm an order: price it from the database (never from the client),
 * persist it, and FIFO-deduct stock — all in one transaction.
 * With `billHeadId` the order is added to that unpaid bill (see addToBill): the bill row is locked and re-checked first,
 * so a bill that is being paid at the same moment cannot take items that would then be left unpaid.
 */
export async function createOrder(input: CreateOrderInput, cashierId: string, billHeadId?: string) {
  // Merge identical lines (same item, size and flavour pair) so snapshot rows stay one-per-distinct-line.
  const merged = new Map<string, CreateOrderLineInput>();
  for (const line of input.items) {
    const halves = line.halves ? ([...line.halves].sort() as [string, string]) : undefined;
    const addOns = line.addOns?.length ? [...line.addOns].sort() : undefined;
    const note = normalizeLineNote(line.note) ?? undefined;
    // Lines with different remarks stay separate: "1 pizza" and "1 pizza, less cheese" are cooked differently.
    const key = `${line.menuItemId}|${line.size ?? ''}|${halves?.join(',') ?? ''}|${addOns?.join(',') ?? ''}|${note ?? ''}`;
    const existing = merged.get(key);
    if (existing) existing.quantity += line.quantity;
    else merged.set(key, { ...line, halves, addOns, note });
  }

  const ids = new Set<string>();
  for (const l of merged.values()) {
    ids.add(l.menuItemId);
    l.halves?.forEach((id) => ids.add(id));
    l.addOns?.forEach((id) => ids.add(id));
  }
  const menuRows = await prisma.menuItem.findMany({ where: { id: { in: [...ids] } }, include: { sizes: true } });
  const byId = new Map(menuRows.map((m) => [m.id, m]));

  const lines = [...merged.values()].map((l) => {
    const priced = priceLine(l, byId);
    // Explicit id so the add-on rows can point at their pizza row.
    return { ...priced, id: randomUUID(), quantity: l.quantity, note: l.note ?? null, lineTotal: priced.unitPrice.mul(l.quantity) };
  });
  // Add-ons are charged per pizza: quantity x price, on top of the pizza line.
  const addOnTotal = (l: (typeof lines)[number]) => l.addOns.reduce((s, a) => s.add(a.price.mul(l.quantity)), new Prisma.Decimal(0));
  const subtotal = lines.reduce((sum, l) => sum.add(l.lineTotal).add(addOnTotal(l)), new Prisma.Decimal(0));
  // An order with nothing to cook (only items switched off for the kitchen) skips it and starts as READY.
  // Delivery needs a platform (Grab / LINE MAN / ShopeeFood); any other method stores none. Checked before anything is written.
  const deliveryPlatform = platformForPayment(input.paymentMethod, input.deliveryPlatform);
  // A Delivery order is charged what the delivery app shows (promos and codes included): the cashier types it, subtotal keeps the menu price.
  const isDelivery = input.paymentMethod === 'DELIVERY';
  const appTotal = isDelivery ? new Prisma.Decimal(requireAppTotal(input.deliveryTotal)) : null;
  const externalOrderRef = isDelivery ? normalizeOrderRef(input.externalOrderRef) : null;
  const goesToKitchen = lines.some((l) => l.menu.needsKitchen);

  // orderNumber has a unique index; if two cashiers collide, retry with a fresh number.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { orderId, warnings } = await prisma.$transaction(async (tx) => {
        if (billHeadId) {
          // Lock the bill so a payment cannot slip in between this check and the new order (markPaid takes the same lock).
          const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM orders WHERE id = ${billHeadId} FOR UPDATE`;
          const head = locked.length ? await tx.order.findUnique({ where: { id: billHeadId } }) : null;
          if (!head) throw new HttpError(404, 'Order not found');
          const closed = billClosedReason(head);
          if (closed) throw new HttpError(409, closed);
          if (head.paymentMethod !== input.paymentMethod) throw new HttpError(409, 'The bill changed while the items were being added: try again');
        }
        const order = await tx.order.create({
          data: {
            orderNumber: await nextOrderNumber(tx),
            orderStatus: goesToKitchen ? 'NEW' : 'READY',
            paymentMethod: input.paymentMethod,
            billOrderId: billHeadId ?? null,
            deliveryPlatform,
            externalOrderRef,
            paymentStatus: input.payNow ? 'PAID' : 'UNPAID',
            paidAt: input.payNow ? new Date() : null,
            subtotal,
            totalAmount: appTotal ?? subtotal,
            cashierId,
            items: {
              create: lines.map((l) => ({
                id: l.id,
                menuItemId: l.menu.id,
                menuNameSnapshot: l.name,
                unitPriceSnapshot: l.unitPrice,
                quantity: l.quantity,
                lineTotal: l.lineTotal,
                note: l.note ?? null,
                size: l.size,
                needsKitchen: l.menu.needsKitchen,
                halfAMenuItemId: l.halves?.[0].id ?? null,
                halfBMenuItemId: l.halves?.[1].id ?? null,
              })),
            },
          },
        });
        // Add-ons: one row per ticked add-on, under the pizza it was ticked for (the pizza rows exist by now).
        const addOnRows = lines.flatMap((l) =>
          l.addOns.map((a) => ({
            orderId: order.id,
            parentItemId: l.id,
            // An add-on is made together with its pizza, so it follows the pizza.
            needsKitchen: l.menu.needsKitchen,
            menuItemId: a.id,
            menuNameSnapshot: a.name,
            unitPriceSnapshot: a.price,
            quantity: l.quantity,
            lineTotal: a.price.mul(l.quantity),
          })),
        );
        if (addOnRows.length) await tx.orderItem.createMany({ data: addOnRows });

        const stockWarnings = await deductStockFifo(tx, {
          orderId: order.id,
          actorId: cashierId,
          // Fractional quantities: size portion factor, or half of each flavour's recipe for Half & Half.
          items: lines.flatMap((l) => [
            ...l.portions.map((p) => ({ menuItemId: p.menuItemId, quantity: p.factor.mul(l.quantity) })),
            // An add-on is a whole item (never scaled by the pizza's size): its own recipe x pizzas.
            ...l.addOns.map((a) => ({ menuItemId: a.id, quantity: l.quantity })),
          ]),
        });
        return { orderId: order.id, warnings: stockWarnings };
      });

      const dto = await loadOrderDto(orderId);
      publish(dto, 'order.created');
      notifyKitchenOfOrder(dto); // LINE message to the clocked-in cooks (best effort, never fails the order)
      // Shop printer (only when PRINTER_HOST is set): the kitchen ticket at once, then the receipt if it was paid now.
      printKitchenTicket(dto);
      if (dto.paymentStatus === 'PAID') printReceiptAfterPayment(dto.id);
      return { order: dto, stockWarnings: warnings as StockWarning[] };
    } catch (err) {
      const isNumberCollision = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
      if (!isNumberCollision || attempt === 4) throw err;
    }
  }
  throw new HttpError(500, 'Could not allocate an order number');
}

export async function listOrders(scope: 'active' | 'today', todayStart: Date, todayEnd: Date) {
  const where: Prisma.OrderWhereInput =
    scope === 'active'
      ? {
          // In-flight orders, plus handed-over orders still waiting for payment (pay-after-service).
          OR: [
            { orderStatus: { in: ['NEW', 'PREPARING', 'READY', 'REJECT_PENDING'] }, paymentStatus: { not: 'VOID' } },
            { orderStatus: 'COMPLETED', paymentStatus: 'UNPAID' },
          ],
        }
      : { createdAt: { gte: todayStart, lt: todayEnd } };
  const orders = await prisma.order.findMany({ where, include: orderInclude, orderBy: { createdAt: 'asc' } });
  return orders.map(toOrderDto);
}

/** Kitchen transitions: NEW -> PREPARING (accept) -> READY. */
export async function advanceKitchenStatus(orderId: string, to: 'PREPARING' | 'READY', actorId: string) {
  const from = to === 'PREPARING' ? 'NEW' : 'PREPARING';
  // Conditional update = atomic compare-and-set; two phones tapping at once can't both win.
  const result = await prisma.order.updateMany({
    where: { id: orderId, orderStatus: from, paymentStatus: { not: 'VOID' } },
    data: {
      orderStatus: to,
      ...(to === 'PREPARING' ? { kitchenAcceptedById: actorId } : {}),
    },
  });
  if (result.count === 0) {
    const existing = await prisma.order.findUnique({ where: { id: orderId }, select: { orderStatus: true } });
    if (!existing) throw new HttpError(404, 'Order not found');
    throw new HttpError(409, `Order is ${existing.orderStatus}, cannot move to ${to}`);
  }
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  return dto;
}

/** What the cashier typed when settling as Delivery (both optional when the order is already a Delivery order). */
export interface DeliverySettle {
  deliveryTotal?: number | null;
  externalOrderRef?: string | null;
}

const NOT_PAYABLE: Order['orderStatus'][] = ['CANCELLED', 'REJECT_PENDING', 'REJECTED'];

/**
 * Settle a Pay Later bill. The id may be any order of the bill: every unpaid order of it (the first order and the orders
 * added later) is paid together, with the same method and time. Voided and rejected orders of the bill are left out;
 * an order still waiting for a reject decision blocks the payment until the cashier decides.
 */
export async function markPaid(orderId: string, method: PaymentMethod, platform?: string | null, extra: DeliverySettle = {}) {
  const deliveryPlatform = platformForPayment(method, platform);
  const target = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, billOrderId: true, paymentStatus: true, orderStatus: true } });
  if (!target) throw new HttpError(404, 'Order not found');
  const headId = target.billOrderId ?? target.id;

  const paidIds = await prisma.$transaction(async (tx) => {
    // Same lock as addToBill: items cannot be added to the bill while it is being paid.
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${headId} FOR UPDATE`;
    if (await tx.payment.count({ where: { billOrderId: headId } })) {
      throw new HttpError(409, 'Part of this bill was already paid with Split pay: use Split pay to pay the rest');
    }
    const members = await tx.order.findMany({
      where: { OR: [{ id: headId }, { billOrderId: headId }] },
      select: { id: true, orderNumber: true, paymentStatus: true, orderStatus: true, paymentMethod: true, subtotal: true, totalAmount: true, externalOrderRef: true },
      orderBy: { createdAt: 'asc' },
    });
    const waiting = members.find((m) => m.orderStatus === 'REJECT_PENDING');
    if (waiting) {
      throw new HttpError(409, waiting.id === orderId && members.length === 1 ? 'This order was rejected by the kitchen: it cannot be paid' : `#${waiting.orderNumber} was rejected by the kitchen: confirm or send it back before taking payment`);
    }
    const payable = members.filter((m) => m.paymentStatus === 'UNPAID' && !NOT_PAYABLE.includes(m.orderStatus));
    if (!payable.length) {
      if (target.orderStatus === 'REJECTED') throw new HttpError(409, 'This order was rejected by the kitchen: it cannot be paid');
      throw new HttpError(409, `Order payment is already ${target.paymentStatus}`);
    }
    // The delivery app has one price for its order; a bill made of several orders was never a single app order.
    if (method === 'DELIVERY' && payable.length > 1) throw new HttpError(400, 'A bill with added items cannot be settled as Delivery: choose Cash, PromptPay or Card');

    const paidAt = new Date();
    for (const before of payable) {
      const wasDelivery = before.paymentMethod === 'DELIVERY';
      // Delivery: the app price (typed now, else the one the order already carries). Anything else is charged at menu prices.
      const totalAmount =
        method === 'DELIVERY'
          ? new Prisma.Decimal(requireAppTotal(extra.deliveryTotal ?? (wasDelivery ? before.totalAmount.toNumber() : null)))
          : before.subtotal;
      const externalOrderRef = method === 'DELIVERY' ? (extra.externalOrderRef !== undefined ? normalizeOrderRef(extra.externalOrderRef) : wasDelivery ? before.externalOrderRef : null) : null;
      const result = await tx.order.updateMany({
        where: { id: before.id, paymentStatus: 'UNPAID', orderStatus: { notIn: NOT_PAYABLE } },
        data: { paymentStatus: 'PAID', paymentMethod: method, deliveryPlatform, totalAmount, externalOrderRef, paidAt },
      });
      if (result.count === 0) throw new HttpError(409, `#${before.orderNumber} changed while it was being paid: try again`);
    }
    return payable.map((m) => m.id);
  });

  const dtos = await Promise.all(paidIds.map(loadOrderDto));
  dtos.forEach((d) => publish(d, 'order.updated'));
  printReceiptAfterPayment(orderId); // one receipt for the whole bill (only when PRINTER_HOST is set)
  return { order: dtos.find((d) => d.id === orderId) ?? (await loadOrderDto(orderId)), orders: dtos };
}

// ---- Split pay ------------------------------------------------------------------------------------------------
// People at one table pay for their own items. Each part (a Payment) covers chosen lines and quantities of the bill
// (e.g. 2 of 4 waters); a pizza's add-ons are always paid with it. The bill's orders stay UNPAID until every payable line
// is paid, then they all become PAID with method SPLIT (settleSplitBill). Delivery bills are paid through the app: no split.

export type SplitMethod = 'CASH' | 'PROMPTPAY' | 'CARD';
export interface SplitLineInput {
  orderItemId: string;
  quantity: number;
}

const billMembersWithPaid = (tx: Prisma.TransactionClient, headId: string) =>
  tx.order.findMany({
    where: { OR: [{ id: headId }, { billOrderId: headId }] },
    include: { items: { include: { paymentItems: { select: { quantity: true, amount: true } } } } },
    orderBy: { createdAt: 'asc' },
  });

/**
 * When a bill paid in parts has nothing left to pay, mark its payable orders PAID (method SPLIT, paid_at = the last part).
 * Also called after a void or a confirmed rejection, which can leave only paid lines behind. Returns the orders it changed.
 */
async function settleSplitBill(tx: Prisma.TransactionClient, headId: string): Promise<string[]> {
  const last = await tx.payment.findFirst({ where: { billOrderId: headId }, orderBy: { paidAt: 'desc' }, select: { paidAt: true } });
  if (!last) return [];
  const members = await billMembersWithPaid(tx, headId);
  if (members.some((m) => m.orderStatus === 'REJECT_PENDING')) return [];
  const payable = members.filter((m) => m.paymentStatus === 'UNPAID' && !NOT_PAYABLE.includes(m.orderStatus));
  if (!payable.length || !payable.every((m) => m.items.every((i) => paidQuantityOf(i) >= i.quantity))) return [];
  for (const m of payable) {
    await tx.order.updateMany({
      where: { id: m.id, paymentStatus: 'UNPAID' },
      data: { paymentStatus: 'PAID', paymentMethod: 'SPLIT', deliveryPlatform: null, externalOrderRef: null, totalAmount: m.subtotal, paidAt: last.paidAt },
    });
  }
  return payable.map((m) => m.id);
}

/** POST /orders/:id/split-pay — pay part of a bill (the id may be any order of the bill). Prints that part's receipt. */
export async function splitPay(orderId: string, method: SplitMethod, lines: SplitLineInput[], cashierId: string) {
  const target = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, billOrderId: true } });
  if (!target) throw new HttpError(404, 'Order not found');
  const headId = target.billOrderId ?? target.id;

  const paymentId = await prisma.$transaction(async (tx) => {
    // Same lock as markPaid / addToBill: one payment of a bill at a time.
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${headId} FOR UPDATE`;
    const members = await billMembersWithPaid(tx, headId);
    const waiting = members.find((m) => m.orderStatus === 'REJECT_PENDING');
    if (waiting) throw new HttpError(409, `#${waiting.orderNumber} was rejected by the kitchen: confirm or send it back before taking payment`);
    const payable = members.filter((m) => m.paymentStatus === 'UNPAID' && !NOT_PAYABLE.includes(m.orderStatus));
    if (!payable.length) throw new HttpError(409, 'This bill is already paid');
    if (payable.some((m) => m.paymentMethod === 'DELIVERY')) throw new HttpError(400, 'A Delivery order is paid through the app: Split pay is not available');

    const items = new Map(payable.flatMap((m) => m.items.map((i) => [i.id, i] as const)));
    const wanted = new Map<string, number>();
    for (const l of lines) wanted.set(l.orderItemId, (wanted.get(l.orderItemId) ?? 0) + l.quantity);

    const rows: Array<{ orderItemId: string; quantity: number; amount: Prisma.Decimal }> = [];
    const take = (i: (typeof payable)[number]['items'][number], q: number) => {
      const left = i.quantity - paidQuantityOf(i);
      if (q > left) throw new HttpError(409, `${i.menuNameSnapshot}: only ${left} left to pay (someone may have paid it meanwhile)`);
      // The last units of a line take whatever is left of its amount, so the parts always add up to the line exactly.
      const paidSoFar = i.paymentItems.reduce((s, p) => s.add(p.amount), new Prisma.Decimal(0));
      const amount = q === left ? i.lineTotal.sub(paidSoFar) : i.lineTotal.div(i.quantity).mul(q).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      rows.push({ orderItemId: i.id, quantity: q, amount });
    };
    for (const [id, q] of wanted) {
      const i = items.get(id);
      if (!i) throw new HttpError(400, 'An item is not on this bill or can no longer be paid: refresh and try again');
      if (i.parentItemId) throw new HttpError(400, 'Choose the pizza: its add-ons are paid together with it');
      take(i, q);
      for (const addOn of [...items.values()].filter((a) => a.parentItemId === id)) take(addOn, q);
    }
    const amount = rows.reduce((s, r) => s.add(r.amount), new Prisma.Decimal(0));
    if (amount.lte(0)) throw new HttpError(400, 'Choose at least one item to pay');

    const payment = await tx.payment.create({ data: { billOrderId: headId, method, amount, cashierId, items: { create: rows } } });
    await settleSplitBill(tx, headId);
    return payment.id;
  });

  const members = await prisma.order.findMany({ where: { OR: [{ id: headId }, { billOrderId: headId }] }, include: orderInclude, orderBy: { createdAt: 'asc' } });
  const dtos = members.map(toOrderDto);
  dtos.forEach((d) => publish(d, 'order.updated'));
  printSplitReceipt(paymentId); // this part's receipt (only when printing is set up)
  const head = dtos.find((d) => d.id === headId);
  const payment = head?.payments.find((p) => p.id === paymentId) ?? null;
  return { payment, orders: dtos, billPaid: dtos.every((d) => d.paymentStatus !== 'UNPAID' || NOT_PAYABLE.includes(d.orderStatus)) };
}

/** Publish the orders a split bill settled after a void / confirmed rejection. */
async function publishSettled(ids: string[]) {
  for (const id of ids) publish(await loadOrderDto(id), 'order.updated');
}

/** Hand-over to the customer. Requires READY; payment may still be UNPAID (customer pays after service). */
export async function completeOrder(orderId: string) {
  const result = await prisma.order.updateMany({
    where: { id: orderId, orderStatus: 'READY', paymentStatus: { in: ['PAID', 'UNPAID'] } },
    data: { orderStatus: 'COMPLETED' },
  });
  if (result.count === 0) {
    const existing = await prisma.order.findUnique({
      where: { id: orderId },
      select: { orderStatus: true, paymentStatus: true },
    });
    if (!existing) throw new HttpError(404, 'Order not found');
    throw new HttpError(409, `Only READY orders can be handed over (now ${existing.orderStatus}/${existing.paymentStatus})`);
  }
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  return dto;
}

/**
 * Void = soft cancellation. Orders and order_items are never deleted.
 * Sets paymentStatus=VOID, orderStatus=CANCELLED and writes the audit trail in one transaction.
 * Stock already auto-deducted is intentionally NOT restored: food may already be prepared;
 * correcting stock is a deliberate MANUAL_ADJUST by a manager.
 */
export async function voidOrder(orderId: string, actorId: string, reason: string, returnStock: boolean) {
  const settled = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.paymentStatus === 'VOID') throw new HttpError(409, 'Order is already void');
    if (order.orderStatus === 'REJECT_PENDING' || order.orderStatus === 'REJECTED') {
      throw new HttpError(409, 'This order is in the reject flow: confirm or send it back instead of voiding it');
    }

    await tx.order.update({
      where: { id: orderId },
      data: {
        paymentStatus: 'VOID',
        orderStatus: 'CANCELLED',
        voidedById: actorId,
        voidReason: reason,
        voidedAt: new Date(),
      },
    });
    // The caller says whether the ingredients go back on the shelf: yes for an order keyed in by mistake, no when the food
    // was really made. Same routine as a confirmed rejection (same batches, ORDER_RESTORE rows, safe to run twice).
    const stockRowsRestored = returnStock ? await restoreOrderStock(tx, { orderId, actorId, reason: `Void ${order.orderNumber}: ${reason}` }) : 0;
    await tx.auditLog.create({
      data: {
        actorId,
        action: 'VOID_ORDER',
        entityType: 'Order',
        entityId: orderId,
        reason,
        metadata: {
          orderNumber: order.orderNumber,
          totalAmount: order.totalAmount.toString(),
          previousOrderStatus: order.orderStatus,
          previousPaymentStatus: order.paymentStatus,
          stockReturned: returnStock,
          stockRowsRestored,
          // Split pay: what of this order was already paid in parts (refund by hand).
          splitPaid: (await tx.paymentItem.aggregate({ where: { orderItem: { orderId } }, _sum: { amount: true } }))._sum.amount?.toString() ?? '0',
        },
      },
    });
    // A bill paid in parts may now have nothing left to pay.
    return settleSplitBill(tx, order.billOrderId ?? order.id);
  });
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  await publishSettled(settled);
  return dto;
}

// ---- Reject flow --------------------------------------------------------------------------------------------
// Kitchen cannot make an order (e.g. an ingredient ran out) -> REJECT_PENDING; the counter then either confirms it
// (REJECTED, stock returned) or sends it back to the kitchen. Never a void and never a delete: every step is audited.

/**
 * Staff rejecting from the kitchen must be clocked in today (managers and owners are not on the shift grid).
 * Currently switched off (REJECT_REQUIRES_CLOCK_IN, default false) because shifts are not used yet.
 */
async function assertOnShift(actor: { id: string; role: string }) {
  if (!env.rejectRequiresClockIn || actor.role !== 'STAFF') return;
  const log = await prisma.attendanceLog.findFirst({
    where: { staffId: actor.id, clockOutAt: null, status: { not: 'REJECTED' }, shift: { shiftDate: shiftDateValue(bangkokDateString()) } },
    select: { id: true },
  });
  if (!log) throw new HttpError(403, 'Clock in first: only staff who are clocked in can reject an order');
}

const reasonLabels = (codes: string[]) => codes.map((c) => KITCHEN_REJECT_REASONS[c as KitchenRejectReason] ?? c).join(', ');

/** Kitchen: reject the whole order. Only while it is still being made (NEW / PREPARING). */
export async function rejectOrder(orderId: string, actor: { id: string; role: string }, reasons: KitchenRejectReason[], note: string | null) {
  const codes = [...new Set(reasons)];
  if (codes.includes('OTHER') && (note?.trim().length ?? 0) < 3) throw new HttpError(400, 'Write a short note when the reason is "Other"');
  await assertOnShift(actor);

  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: { select: { needsKitchen: true } } } });
    if (!order) throw new HttpError(404, 'Order not found');
    if (!order.items.some((i) => i.needsKitchen)) throw new HttpError(409, 'Nothing in this order is made in the kitchen');
    if (await tx.paymentItem.count({ where: { orderItem: { orderId } } })) {
      throw new HttpError(409, 'Part of this order is already paid (Split pay): ask the counter before rejecting it');
    }
    const moved = await tx.order.updateMany({
      where: { id: orderId, orderStatus: { in: ['NEW', 'PREPARING'] }, paymentStatus: { not: 'VOID' } },
      data: {
        orderStatus: 'REJECT_PENDING',
        statusBeforeReject: order.orderStatus,
        rejectReasons: codes,
        rejectNote: note?.trim() || null,
        rejectedById: actor.id,
        rejectedAt: new Date(),
        rejectResolution: null,
        rejectResolutionNote: null,
      },
    });
    if (moved.count === 0) throw new HttpError(409, `Order is ${order.orderStatus}: only an order that is still being made can be rejected`);
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'REJECT_ORDER',
        entityType: 'Order',
        entityId: orderId,
        reason: reasonLabels(codes) + (note?.trim() ? ` · ${note.trim()}` : ''),
        metadata: {
          orderNumber: order.orderNumber,
          totalAmount: order.totalAmount.toString(),
          paymentStatus: order.paymentStatus,
          previousOrderStatus: order.orderStatus,
          reasons: codes,
          note: note?.trim() || null,
        },
      },
    });
  });
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  return dto;
}

/** Counter: confirm the kitchen's rejection. Final (REJECTED): the stock is returned and the sale no longer counts. */
export async function confirmReject(orderId: string, actor: { id: string }, resolution: CounterRejectResolution, note: string | null) {
  if (resolution === 'OTHER' && (note?.trim().length ?? 0) < 3) throw new HttpError(400, 'Write a short note when the outcome is "Other"');

  const settled = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.orderStatus !== 'REJECT_PENDING') throw new HttpError(409, `Order is ${order.orderStatus}: there is no rejection to confirm`);
    if (order.paymentStatus === 'PAID' && resolution === 'NO_PAYMENT_TAKEN') throw new HttpError(400, 'This order was already paid: choose "Money refunded" or another outcome');
    if (order.paymentStatus === 'UNPAID' && resolution === 'REFUNDED') throw new HttpError(400, 'This order was never paid, so there is nothing to refund');

    const moved = await tx.order.updateMany({
      where: { id: orderId, orderStatus: 'REJECT_PENDING' },
      data: { orderStatus: 'REJECTED', rejectResolution: resolution, rejectResolutionNote: note?.trim() || null, rejectConfirmedById: actor.id, rejectConfirmedAt: new Date() },
    });
    if (moved.count === 0) throw new HttpError(409, 'Someone else already handled this rejection');
    const restored = await restoreOrderStock(tx, { orderId, actorId: actor.id, reason: `Order ${order.orderNumber} rejected: stock returned` });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'REJECT_CONFIRM',
        entityType: 'Order',
        entityId: orderId,
        reason: COUNTER_REJECT_RESOLUTIONS[resolution] + (note?.trim() ? ` · ${note.trim()}` : ''),
        metadata: {
          orderNumber: order.orderNumber,
          totalAmount: order.totalAmount.toString(),
          paymentStatus: order.paymentStatus,
          paymentMethod: order.paymentMethod,
          kitchenReasons: order.rejectReasons,
          kitchenNote: order.rejectNote,
          resolution,
          note: note?.trim() || null,
          stockRowsRestored: restored,
        },
      },
    });
    // The rest of a bill paid in parts may now be fully paid.
    return settleSplitBill(tx, order.billOrderId ?? order.id);
  });
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  await publishSettled(settled);
  return dto;
}

/** Counter: do not accept the rejection, the kitchen makes the order after all (it returns to where it was). */
export async function returnRejectedToKitchen(orderId: string, actor: { id: string }, note: string | null) {
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.orderStatus !== 'REJECT_PENDING') throw new HttpError(409, `Order is ${order.orderStatus}: there is no rejection to send back`);
    const back = order.statusBeforeReject === 'PREPARING' ? 'PREPARING' : 'NEW';
    const moved = await tx.order.updateMany({
      where: { id: orderId, orderStatus: 'REJECT_PENDING' },
      data: { orderStatus: back, statusBeforeReject: null, rejectReasons: [], rejectNote: null, rejectedById: null, rejectedAt: null, rejectResolution: null, rejectResolutionNote: null },
    });
    if (moved.count === 0) throw new HttpError(409, 'Someone else already handled this rejection');
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: 'REJECT_RETURN',
        entityType: 'Order',
        entityId: orderId,
        reason: note?.trim() || 'Sent back to the kitchen',
        metadata: { orderNumber: order.orderNumber, returnedTo: back, kitchenReasons: order.rejectReasons, kitchenNote: order.rejectNote, rejectedById: order.rejectedById },
      },
    });
  });
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  return dto;
}
