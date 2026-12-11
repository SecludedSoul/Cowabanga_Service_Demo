import { Prisma } from '@prisma/client';
import type { Order, OrderItem, PaymentMethod, User } from '@prisma/client';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { deductStockFifo, type StockWarning } from './fifo';
import { broadcast } from './sse';

const orderInclude = {
  items: { orderBy: { menuNameSnapshot: 'asc' } },
  cashier: { select: { displayName: true } },
  kitchenAcceptedBy: { select: { displayName: true } },
} satisfies Prisma.OrderInclude;

type OrderWithRelations = Order & {
  items: OrderItem[];
  cashier: Pick<User, 'displayName'>;
  kitchenAcceptedBy: Pick<User, 'displayName'> | null;
};

/** JSON shape sent to clients (Decimals -> numbers). */
export function toOrderDto(o: OrderWithRelations) {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    orderStatus: o.orderStatus,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    subtotal: o.subtotal.toNumber(),
    totalAmount: o.totalAmount.toNumber(),
    cashierName: o.cashier.displayName,
    kitchenAcceptedByName: o.kitchenAcceptedBy?.displayName ?? null,
    voidReason: o.voidReason,
    paidAt: o.paidAt,
    voidedAt: o.voidedAt,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    items: o.items.map((i) => ({
      id: i.id,
      menuItemId: i.menuItemId,
      name: i.menuNameSnapshot,
      unitPrice: i.unitPriceSnapshot.toNumber(),
      quantity: i.quantity,
      lineTotal: i.lineTotal.toNumber(),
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

export interface CreateOrderInput {
  items: Array<{ menuItemId: string; quantity: number }>;
  paymentMethod: PaymentMethod;
  payNow: boolean;
}

/**
 * Confirm an order: price it from the database (never from the client),
 * persist it, and FIFO-deduct stock — all in one transaction.
 */
export async function createOrder(input: CreateOrderInput, cashierId: string) {
  // Merge duplicate lines so the snapshot rows stay one-per-menu-item.
  const merged = new Map<string, number>();
  for (const line of input.items) {
    merged.set(line.menuItemId, (merged.get(line.menuItemId) ?? 0) + line.quantity);
  }

  const menuItems = await prisma.menuItem.findMany({
    where: { id: { in: [...merged.keys()] }, isActive: true },
  });
  if (menuItems.length !== merged.size) {
    throw new HttpError(400, 'One or more menu items are unavailable');
  }

  const lines = menuItems.map((m) => {
    const quantity = merged.get(m.id)!;
    return { menu: m, quantity, lineTotal: m.price.mul(quantity) };
  });
  const subtotal = lines.reduce((sum, l) => sum.add(l.lineTotal), new Prisma.Decimal(0));

  // orderNumber has a unique index; if two cashiers collide, retry with a fresh number.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { orderId, warnings } = await prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            orderNumber: await nextOrderNumber(tx),
            paymentMethod: input.paymentMethod,
            paymentStatus: input.payNow ? 'PAID' : 'UNPAID',
            paidAt: input.payNow ? new Date() : null,
            subtotal,
            totalAmount: subtotal,
            cashierId,
            items: {
              create: lines.map((l) => ({
                menuItemId: l.menu.id,
                menuNameSnapshot: l.menu.name,
                unitPriceSnapshot: l.menu.price,
                quantity: l.quantity,
                lineTotal: l.lineTotal,
              })),
            },
          },
        });
        const stockWarnings = await deductStockFifo(tx, {
          orderId: order.id,
          actorId: cashierId,
          items: lines.map((l) => ({ menuItemId: l.menu.id, quantity: l.quantity })),
        });
        return { orderId: order.id, warnings: stockWarnings };
      });

      const dto = await loadOrderDto(orderId);
      publish(dto, 'order.created');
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
            { orderStatus: { in: ['NEW', 'PREPARING', 'READY'] }, paymentStatus: { not: 'VOID' } },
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

/** Settle a Pay Later order. */
export async function markPaid(orderId: string, method: PaymentMethod) {
  const result = await prisma.order.updateMany({
    where: { id: orderId, paymentStatus: 'UNPAID', orderStatus: { not: 'CANCELLED' } },
    data: { paymentStatus: 'PAID', paymentMethod: method, paidAt: new Date() },
  });
  if (result.count === 0) {
    const existing = await prisma.order.findUnique({ where: { id: orderId }, select: { paymentStatus: true } });
    if (!existing) throw new HttpError(404, 'Order not found');
    throw new HttpError(409, `Order payment is already ${existing.paymentStatus}`);
  }
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  return dto;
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
export async function voidOrder(orderId: string, actorId: string, reason: string) {
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.paymentStatus === 'VOID') throw new HttpError(409, 'Order is already void');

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
        },
      },
    });
  });
  const dto = await loadOrderDto(orderId);
  publish(dto, 'order.updated');
  return dto;
}
