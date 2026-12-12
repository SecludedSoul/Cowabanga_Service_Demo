import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { addDays, bangkokDateString, bangkokDaysUntil, bangkokInstant } from '../lib/time';
import { tracksExpiry } from '../lib/stockTypes';
import { requireRole, verifyToken } from '../middleware/auth';
import { drainIngredientFifo } from '../services/fifo';

export const stockRouter = Router();
stockRouter.use(verifyToken, requireRole(['STAFF', 'ADMIN', 'MANAGER']));

const EXPIRY_WINDOW_DAYS = 2;

const qty = z.number().positive().max(100_000).transform((n) => new Prisma.Decimal(n.toFixed(2)));

// GET /api/stock/ingredients — picker data with on-hand totals
stockRouter.get('/ingredients', async (_req, res) => {
  const [ingredients, totals] = await Promise.all([
    prisma.ingredient.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
    prisma.inventoryBatch.groupBy({
      by: ['ingredientId'],
      where: { status: 'ACTIVE', remainingQuantity: { gt: 0 } },
      _sum: { remainingQuantity: true },
    }),
  ]);
  const onHand = new Map(totals.map((t) => [t.ingredientId, t._sum.remainingQuantity?.toNumber() ?? 0]));
  res.json({
    ingredients: ingredients.map((i) => ({
      id: i.id,
      name: i.name,
      unit: i.unit,
      defaultShelfLifeDays: i.defaultShelfLifeDays,
      type: i.type,
      onHand: onHand.get(i.id) ?? 0,
      minStockThreshold: i.minStockThreshold.toNumber(),
    })),
  });
});

// GET /api/stock/expiring — ACTIVE batches expiring within 2 Bangkok days (or already past expiry)
stockRouter.get('/expiring', async (_req, res) => {
  const horizon = bangkokInstant(addDays(bangkokDateString(), EXPIRY_WINDOW_DAYS), '23:59');
  const batches = await prisma.inventoryBatch.findMany({
    // Supplies never expire; their batches have no expiry date and are skipped here.
    where: { status: 'ACTIVE', remainingQuantity: { gt: 0 }, expiresAt: { lte: horizon }, ingredient: { type: { not: 'SUPPLY' } } },
    include: { ingredient: { select: { name: true, unit: true } } },
    orderBy: { expiresAt: 'asc' },
  });
  const now = new Date();
  res.json({
    // `expiresAt: { lte }` already excludes null (no-expiry) batches; the filter narrows the type for TypeScript.
    batches: batches.flatMap((b) =>
      b.expiresAt
        ? [
            {
              id: b.id,
              batchCode: b.batchCode,
              ingredientName: b.ingredient.name,
              unit: b.ingredient.unit,
              remainingQuantity: b.remainingQuantity.toNumber(),
              expiresAt: b.expiresAt,
              daysLeft: bangkokDaysUntil(b.expiresAt, now), // 0 = today, <0 = overdue
              expired: b.expiresAt < now,
            },
          ]
        : [],
    ),
  });
});

// POST /api/stock/in — receive a batch with its expiry date (not needed for supplies)
const stockInBody = z.object({
  ingredientId: z.string().uuid(),
  quantity: qty,
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

stockRouter.post('/in', async (req, res) => {
  const b = stockInBody.parse(req.body);
  const ingredient = await prisma.ingredient.findUnique({ where: { id: b.ingredientId } });
  if (!ingredient?.isActive) throw new HttpError(404, 'Ingredient not found');

  // Everything except supplies must carry an expiry date; a supply batch simply never expires.
  if (!b.expiryDate && tracksExpiry(ingredient.type)) throw new HttpError(400, `${ingredient.name}: an expiry date is required`);
  if (b.expiryDate && Number.isNaN(Date.parse(b.expiryDate))) throw new HttpError(400, 'Invalid expiry date');
  if (b.expiryDate && b.expiryDate < bangkokDateString()) throw new HttpError(400, 'Expiry date is in the past');
  // Expires at the end of the printed day, Bangkok time.
  const expiresAt = !b.expiryDate || !tracksExpiry(ingredient.type) ? null : bangkokInstant(b.expiryDate, '23:59');
  const code = `${ingredient.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 5).toUpperCase()}-${bangkokDateString().replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`;

  const batch = await prisma.$transaction(async (tx) => {
    const created = await tx.inventoryBatch.create({
      data: {
        ingredientId: ingredient.id,
        batchCode: code,
        initialQuantity: b.quantity,
        remainingQuantity: b.quantity,
        expiresAt,
        receivedById: req.user!.id,
      },
    });
    await tx.stockTransaction.create({
      data: {
        ingredientId: ingredient.id,
        batchId: created.id,
        type: 'STOCK_IN',
        quantityDelta: b.quantity,
        reason: expiresAt ? `Stock in (exp ${b.expiryDate})` : 'Stock in (no expiry)',
        actorId: req.user!.id,
      },
    });
    return created;
  });
  res.status(201).json({ batch: { id: batch.id, batchCode: batch.batchCode, expiresAt: batch.expiresAt } });
});

// POST /api/stock/out — Waste / Out. FIFO from the oldest batches; refuses to go negative.
const WASTE_REASONS = ['EXPIRED', 'SPOILED', 'DROPPED', 'STAFF_MEAL', 'OTHER'] as const;
const stockOutBody = z.object({
  ingredientId: z.string().uuid(),
  quantity: qty,
  reason: z.enum(WASTE_REASONS),
  note: z.string().trim().max(200).optional(),
});

stockRouter.post('/out', async (req, res) => {
  const b = stockOutBody.parse(req.body);
  const ingredient = await prisma.ingredient.findUnique({ where: { id: b.ingredientId } });
  if (!ingredient?.isActive) throw new HttpError(404, 'Ingredient not found');

  await prisma.$transaction(async (tx) => {
    const shortBy = await drainIngredientFifo(tx, {
      ingredientId: ingredient.id,
      quantity: b.quantity,
      type: 'WASTE',
      actorId: req.user!.id,
      reason: b.note ? `${b.reason}: ${b.note}` : b.reason,
    });
    // Throwing rolls the whole transaction back, so a refused request leaves no partial deduction.
    if (shortBy.gt(0)) {
      throw new HttpError(409, `Only ${b.quantity.sub(shortBy).toString()} ${ingredient.unit} of ${ingredient.name} on record`);
    }
  });
  res.status(201).json({ ok: true });
});
