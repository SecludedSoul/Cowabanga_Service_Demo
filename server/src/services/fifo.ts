import { Prisma } from '@prisma/client';

export interface StockWarning {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  shortBy: number;
}

interface BatchRow {
  id: string;
  remaining_quantity: Prisma.Decimal;
}

/**
 * Drain `quantity` of one ingredient from ACTIVE batches in `expires_at ASC` order (FIFO).
 * Locks the batches (FOR UPDATE) so concurrent callers can't double-spend them, writes one
 * `stock_transactions` row per batch touched (negative delta) and flips emptied batches to DEPLETED.
 * MUST run inside the caller's `prisma.$transaction`.
 *
 * Returns the quantity that could NOT be satisfied (0 when stock was sufficient).
 */
export async function drainIngredientFifo(
  tx: Prisma.TransactionClient,
  p: {
    ingredientId: string;
    quantity: Prisma.Decimal;
    type: 'AUTO_DEDUCT' | 'WASTE';
    actorId: string;
    reason: string;
    orderId?: string;
  },
): Promise<Prisma.Decimal> {
  const batches = await tx.$queryRaw<BatchRow[]>`
    SELECT id, remaining_quantity
    FROM inventory_batches
    WHERE ingredient_id = ${p.ingredientId}
      AND status = 'ACTIVE'
      AND remaining_quantity > 0
    ORDER BY expires_at ASC NULLS LAST, received_at ASC
    FOR UPDATE`;

  let remainingNeed = p.quantity;
  for (const batch of batches) {
    if (remainingNeed.lte(0)) break;

    const available = new Prisma.Decimal(batch.remaining_quantity);
    const take = Prisma.Decimal.min(available, remainingNeed);
    const left = available.sub(take);

    await tx.inventoryBatch.update({
      where: { id: batch.id },
      data: { remainingQuantity: left, status: left.lte(0) ? 'DEPLETED' : 'ACTIVE' },
    });
    await tx.stockTransaction.create({
      data: {
        ingredientId: p.ingredientId,
        batchId: batch.id,
        orderId: p.orderId,
        type: p.type,
        quantityDelta: take.neg(),
        reason: p.reason,
        actorId: p.actorId,
      },
    });
    remainingNeed = remainingNeed.sub(take);
  }
  return remainingNeed;
}

/**
 * FIFO auto-deduct for a confirmed order. MUST be called with the interactive
 * transaction client of the same `prisma.$transaction` that creates the order.
 *
 * Ingredient requirements = recipe_items (BOM) x quantity, summed per ingredient.
 * `quantity` may be fractional (size portion factor, or half of a Half & Half tray). The total per
 * ingredient is rounded to 2 decimals once, after summing, because stock columns are DECIMAL(10,2):
 * rounding per line would drift (8 slices of 1/8 must cost exactly 1 dough ball).
 *
 * If stock records are short we still deduct what exists and report the gap in
 * the returned warnings instead of blocking the counter: the pizza is already
 * being made, and the shortfall is a stock-count problem to fix, not a reason
 * to refuse a customer. Quantities never go negative.
 */
export async function deductStockFifo(
  tx: Prisma.TransactionClient,
  params: { orderId: string; actorId: string; items: Array<{ menuItemId: string; quantity: Prisma.Decimal.Value }> },
): Promise<StockWarning[]> {
  const { orderId, actorId, items } = params;

  const recipe = await tx.recipeItem.findMany({
    where: { menuItemId: { in: items.map((i) => i.menuItemId) } },
    include: { ingredient: { select: { id: true, name: true, unit: true } } },
  });

  const needed = new Map<string, { qty: Prisma.Decimal; name: string; unit: string }>();
  for (const line of items) {
    for (const r of recipe.filter((x) => x.menuItemId === line.menuItemId)) {
      const add = r.quantityRequired.mul(line.quantity);
      const current = needed.get(r.ingredientId);
      needed.set(r.ingredientId, {
        qty: (current?.qty ?? new Prisma.Decimal(0)).add(add),
        name: r.ingredient.name,
        unit: r.ingredient.unit,
      });
    }
  }

  const warnings: StockWarning[] = [];

  // Deterministic lock order (by ingredient id) avoids deadlocks between concurrent orders.
  for (const [ingredientId, info] of [...needed.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const quantity = info.qty.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (quantity.lte(0)) continue;
    const shortBy = await drainIngredientFifo(tx, {
      ingredientId,
      quantity,
      type: 'AUTO_DEDUCT',
      actorId,
      reason: 'Order auto-deduct (FIFO)',
      orderId,
    });
    if (shortBy.gt(0)) {
      warnings.push({ ingredientId, ingredientName: info.name, unit: info.unit, shortBy: shortBy.toNumber() });
    }
  }

  return warnings;
}

/**
 * Give an order's stock back (used when a rejection is confirmed): every AUTO_DEDUCT row of the order is put back
 * into the same batch it came from and logged as an ORDER_RESTORE row. A depleted batch becomes ACTIVE again.
 * Safe to call twice: it does nothing when the order already has restore rows. MUST run inside the caller's transaction.
 * Returns how many deduction rows were restored.
 */
export async function restoreOrderStock(tx: Prisma.TransactionClient, p: { orderId: string; actorId: string; reason: string }): Promise<number> {
  const already = await tx.stockTransaction.count({ where: { orderId: p.orderId, type: 'ORDER_RESTORE' } });
  if (already > 0) return 0;
  const deductions = await tx.stockTransaction.findMany({
    where: { orderId: p.orderId, type: 'AUTO_DEDUCT', batchId: { not: null } },
    orderBy: { createdAt: 'asc' },
  });
  for (const d of deductions) {
    const qty = d.quantityDelta.neg(); // deductions are negative
    if (qty.lte(0)) continue;
    const batch = await tx.inventoryBatch.findUnique({ where: { id: d.batchId! }, select: { status: true } });
    if (!batch) continue;
    await tx.inventoryBatch.update({
      where: { id: d.batchId! },
      data: { remainingQuantity: { increment: qty }, ...(batch.status === 'DEPLETED' ? { status: 'ACTIVE' } : {}) },
    });
    await tx.stockTransaction.create({
      data: { ingredientId: d.ingredientId, batchId: d.batchId, orderId: p.orderId, type: 'ORDER_RESTORE', quantityDelta: qty, reason: p.reason, actorId: p.actorId },
    });
  }
  return deductions.length;
}
