import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { requireRole, verifyToken } from '../middleware/auth';

export const adminRouter = Router();
adminRouter.use(verifyToken, requireRole(['ADMIN', 'OWNER']));

const dec = (n: number) => new Prisma.Decimal(n.toFixed(2));
const price = z.number().min(0).max(100_000);
const quantity = z.number().positive().max(1_000_000);
// Same-origin asset or https only — never javascript:/data: URLs in an <img src>.
const imageUrl = z
  .string()
  .trim()
  .max(500)
  .regex(/^(\/images\/[\w./-]+|https:\/\/[^\s]+)$/, 'Use /images/… or an https:// URL')
  .nullable();

// ---------- menu items & recipes (BOM) -----------------------------------------------------

const menuInclude = {
  recipeItems: { include: { ingredient: { select: { id: true, name: true, unit: true, defaultShelfLifeDays: true } } } },
} satisfies Prisma.MenuItemInclude;

type MenuWithRecipe = Prisma.MenuItemGetPayload<{ include: typeof menuInclude }>;

const menuDto = (m: MenuWithRecipe) => ({
  id: m.id,
  name: m.name,
  category: m.category,
  description: m.description,
  price: m.price.toNumber(),
  imageUrl: m.imageUrl,
  isActive: m.isActive,
  recipe: m.recipeItems
    .map((r) => ({
      ingredientId: r.ingredientId,
      ingredientName: r.ingredient.name,
      unit: r.ingredient.unit,
      shelfLifeDays: r.ingredient.defaultShelfLifeDays,
      quantityRequired: r.quantityRequired.toNumber(),
    }))
    .sort((a, b) => a.ingredientName.localeCompare(b.ingredientName)),
});

adminRouter.get('/menus', async (_req, res) => {
  const menus = await prisma.menuItem.findMany({ include: menuInclude, orderBy: [{ category: 'asc' }, { price: 'desc' }, { name: 'asc' }] });
  res.json({ menus: menus.map(menuDto) });
});

const menuBody = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.enum(['SIGNATURE_PIZZA', 'DRINK', 'ADD_ON']),
  description: z.string().trim().max(200).nullable().optional(),
  price,
  imageUrl: imageUrl.optional(),
  isActive: z.boolean().optional(),
});

function snapshot(m: { name: string; category: string; description: string | null; price: Prisma.Decimal; imageUrl: string | null; isActive: boolean }) {
  return { name: m.name, category: m.category, description: m.description, price: m.price.toString(), imageUrl: m.imageUrl, isActive: m.isActive };
}

adminRouter.post('/menus', async (req, res) => {
  const b = menuBody.parse(req.body);
  const created = await prisma.$transaction(async (tx) => {
    const m = await tx.menuItem.create({
      data: { name: b.name, category: b.category, description: b.description ?? null, price: dec(b.price), imageUrl: b.imageUrl ?? null, isActive: b.isActive ?? true },
      include: menuInclude,
    });
    await tx.auditLog.create({
      data: { actorId: req.user!.id, action: 'MENU_UPDATE', entityType: 'MenuItem', entityId: m.id, reason: 'Created', metadata: { after: snapshot(m) } },
    });
    return m;
  }).catch(rethrowDuplicate('A menu item with this name already exists'));
  res.status(201).json({ menu: menuDto(created) });
});

adminRouter.patch('/menus/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const b = menuBody.partial().parse(req.body);
  const updated = await prisma.$transaction(async (tx) => {
    const before = await tx.menuItem.findUnique({ where: { id } });
    if (!before) throw new HttpError(404, 'Menu item not found');
    const m = await tx.menuItem.update({
      where: { id },
      data: {
        name: b.name,
        category: b.category,
        description: b.description,
        imageUrl: b.imageUrl,
        isActive: b.isActive,
        price: b.price === undefined ? undefined : dec(b.price),
      },
      include: menuInclude,
    });
    await tx.auditLog.create({
      data: { actorId: req.user!.id, action: 'MENU_UPDATE', entityType: 'MenuItem', entityId: id, metadata: { before: snapshot(before), after: snapshot(m) } },
    });
    return m;
  }).catch(rethrowDuplicate('A menu item with this name already exists'));
  res.json({ menu: menuDto(updated) });
});

// PUT /api/admin/menus/:id/recipe — replaces the whole BOM atomically. Future orders deduct from this.
const recipeBody = z.object({
  items: z
    .array(z.object({ ingredientId: z.string().uuid(), quantityRequired: quantity }))
    .max(30)
    .refine((items) => new Set(items.map((i) => i.ingredientId)).size === items.length, 'Each ingredient can only appear once'),
});

adminRouter.put('/menus/:id/recipe', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const { items } = recipeBody.parse(req.body);

  const updated = await prisma.$transaction(async (tx) => {
    const menu = await tx.menuItem.findUnique({ where: { id }, include: menuInclude });
    if (!menu) throw new HttpError(404, 'Menu item not found');
    const known = await tx.ingredient.count({ where: { id: { in: items.map((i) => i.ingredientId) } } });
    if (known !== items.length) throw new HttpError(400, 'Unknown ingredient in recipe');

    await tx.recipeItem.deleteMany({ where: { menuItemId: id } });
    await tx.recipeItem.createMany({
      data: items.map((i) => ({ menuItemId: id, ingredientId: i.ingredientId, quantityRequired: dec(i.quantityRequired) })),
    });
    await tx.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: 'RECIPE_UPDATE',
        entityType: 'MenuItem',
        entityId: id,
        metadata: {
          menu: menu.name,
          before: menu.recipeItems.map((r) => ({ ingredient: r.ingredient.name, qty: r.quantityRequired.toString() })),
          after: items,
        },
      },
    });
    return tx.menuItem.findUniqueOrThrow({ where: { id }, include: menuInclude });
  });
  res.json({ menu: menuDto(updated) });
});

// ---------- ingredients & shelf life -------------------------------------------------------

const ingredientDto = (i: Prisma.IngredientGetPayload<object>) => ({
  id: i.id,
  name: i.name,
  unit: i.unit,
  minStockThreshold: i.minStockThreshold.toNumber(),
  defaultShelfLifeDays: i.defaultShelfLifeDays,
  alertBeforeExpiryDays: i.alertBeforeExpiryDays,
  isActive: i.isActive,
});

adminRouter.get('/ingredients', async (_req, res) => {
  const items = await prisma.ingredient.findMany({ orderBy: { name: 'asc' } });
  res.json({ ingredients: items.map(ingredientDto) });
});

const ingredientBody = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(20),
  minStockThreshold: z.number().min(0).max(1_000_000),
  defaultShelfLifeDays: z.number().int().min(1).max(3650),
  alertBeforeExpiryDays: z.number().int().min(0).max(365),
  isActive: z.boolean().optional(),
});

adminRouter.post('/ingredients', async (req, res) => {
  const b = ingredientBody.parse(req.body);
  const created = await prisma.ingredient
    .create({ data: { ...b, minStockThreshold: dec(b.minStockThreshold) } })
    .catch(rethrowDuplicate('An ingredient with this name already exists'));
  res.status(201).json({ ingredient: ingredientDto(created) });
});

adminRouter.patch('/ingredients/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const b = ingredientBody.partial().parse(req.body);
  const updated = await prisma.$transaction(async (tx) => {
    const before = await tx.ingredient.findUnique({ where: { id } });
    if (!before) throw new HttpError(404, 'Ingredient not found');
    const i = await tx.ingredient.update({
      where: { id },
      data: { ...b, minStockThreshold: b.minStockThreshold === undefined ? undefined : dec(b.minStockThreshold) },
    });
    // No dedicated audit action for ingredient config; RECIPE_UPDATE on an Ingredient entity is the closest fit.
    await tx.auditLog.create({
      data: { actorId: req.user!.id, action: 'RECIPE_UPDATE', entityType: 'Ingredient', entityId: id, metadata: { before: ingredientDto(before), after: ingredientDto(i) } },
    });
    return i;
  }).catch(rethrowDuplicate('An ingredient with this name already exists'));
  res.json({ ingredient: ingredientDto(updated) });
});

// ---------- emergency stock adjust ---------------------------------------------------------

// GET /api/admin/stock/batches — live batches an admin may correct
adminRouter.get('/stock/batches', async (_req, res) => {
  const batches = await prisma.inventoryBatch.findMany({
    where: { status: 'ACTIVE' },
    include: { ingredient: { select: { name: true, unit: true } } },
    orderBy: [{ ingredient: { name: 'asc' } }, { expiresAt: 'asc' }],
  });
  res.json({
    batches: batches.map((b) => ({
      id: b.id,
      batchCode: b.batchCode,
      ingredientName: b.ingredient.name,
      unit: b.ingredient.unit,
      remainingQuantity: b.remainingQuantity.toNumber(),
      expiresAt: b.expiresAt,
    })),
  });
});

// POST /api/admin/stock/adjust { batchId, newQuantity, reason } — sets a batch to the counted quantity.
const adjustBody = z.object({
  batchId: z.string().uuid(),
  newQuantity: z.number().min(0).max(1_000_000),
  reason: z.string().trim().min(3, 'A reason is required').max(200),
});

adminRouter.post('/stock/adjust', async (req, res) => {
  const b = adjustBody.parse(req.body);
  const target = dec(b.newQuantity);

  const result = await prisma.$transaction(async (tx) => {
    // Lock the batch so a concurrent order can't deduct between our read and write.
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM inventory_batches WHERE id = ${b.batchId} FOR UPDATE`;
    if (!rows.length) throw new HttpError(404, 'Batch not found');
    const batch = await tx.inventoryBatch.findUniqueOrThrow({ where: { id: b.batchId }, include: { ingredient: true } });
    if (batch.status !== 'ACTIVE' && batch.status !== 'DEPLETED') throw new HttpError(409, `Batch is ${batch.status} and cannot be adjusted`);

    const delta = target.sub(batch.remainingQuantity);
    if (delta.isZero()) throw new HttpError(400, 'New quantity equals the current quantity');

    await tx.inventoryBatch.update({ where: { id: batch.id }, data: { remainingQuantity: target, status: target.lte(0) ? 'DEPLETED' : 'ACTIVE' } });
    await tx.stockTransaction.create({
      data: { ingredientId: batch.ingredientId, batchId: batch.id, type: 'MANUAL_ADJUST', quantityDelta: delta, reason: b.reason, actorId: req.user!.id },
    });
    await tx.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: 'MANUAL_STOCK_ADJUST',
        entityType: 'InventoryBatch',
        entityId: batch.id,
        reason: b.reason,
        metadata: {
          ingredient: batch.ingredient.name,
          unit: batch.ingredient.unit,
          batchCode: batch.batchCode,
          before: batch.remainingQuantity.toString(),
          after: target.toString(),
          delta: delta.toString(),
        },
      },
    });
    return { delta: delta.toNumber() };
  });
  res.json({ ok: true, ...result });
});

function rethrowDuplicate(message: string) {
  return (err: unknown): never => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new HttpError(409, message);
    throw err;
  };
}
