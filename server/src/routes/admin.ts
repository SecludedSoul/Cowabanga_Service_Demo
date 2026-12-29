import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { INGREDIENT_TYPES, TYPE_LABEL, usableInRecipe } from '../lib/stockTypes';
import { requireRole, verifyToken } from '../middleware/auth';
import { staffRouter } from './adminStaff';
import { menuPhotoUpload } from './menuPhotos';

export const adminRouter = Router();
adminRouter.use(verifyToken, requireRole(['ADMIN', 'OWNER']));
adminRouter.use('/staff', staffRouter);
adminRouter.post('/menu-photos', ...menuPhotoUpload);

const dec = (n: number) => new Prisma.Decimal(n.toFixed(2));
const price = z.number().min(0).max(100_000);
const quantity = z.number().positive().max(1_000_000);
// Same-origin asset or https only — never javascript:/data: URLs in an <img src>.
const imageUrl = z
  .string()
  .trim()
  .max(500)
  .regex(/^(\/images\/[\w./-]+|\/api\/menu-photos\/[0-9a-f]{40}\.jpg|https:\/\/[^\s]+)$/, 'Use /images/… or an https:// URL')
  .nullable();

// ---------- menu items & recipes (BOM) -----------------------------------------------------

const menuInclude = {
  recipeItems: { include: { ingredient: { select: { id: true, name: true, unit: true, defaultShelfLifeDays: true } } } },
  sizes: { orderBy: { size: 'asc' } },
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
  isHalfHalf: m.isHalfHalf,
  needsKitchen: m.needsKitchen,
  sizes: m.sizes.map((s) => ({ size: s.size, price: s.price.toNumber(), portionFactor: s.portionFactor.toNumber(), isActive: s.isActive })),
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
  isHalfHalf: z.boolean().optional(),
  needsKitchen: z.boolean().optional(),
});

function snapshot(m: { name: string; category: string; description: string | null; price: Prisma.Decimal; imageUrl: string | null; isActive: boolean; isHalfHalf: boolean; needsKitchen: boolean }) {
  return { name: m.name, category: m.category, description: m.description, price: m.price.toString(), imageUrl: m.imageUrl, isActive: m.isActive, isHalfHalf: m.isHalfHalf, needsKitchen: m.needsKitchen };
}

const HALF_HALF_RULE = 'Half & Half must be a signature pizza';

adminRouter.post('/menus', async (req, res) => {
  const b = menuBody.parse(req.body);
  if (b.isHalfHalf && b.category !== 'SIGNATURE_PIZZA') throw new HttpError(400, HALF_HALF_RULE);
  const created = await prisma.$transaction(async (tx) => {
    const m = await tx.menuItem.create({
      data: { name: b.name, category: b.category, description: b.description ?? null, price: dec(b.price), imageUrl: b.imageUrl ?? null, isActive: b.isActive ?? true, isHalfHalf: b.isHalfHalf ?? false, needsKitchen: b.needsKitchen ?? true },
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
    const before = await tx.menuItem.findUnique({ where: { id }, include: { sizes: true } });
    if (!before) throw new HttpError(404, 'Menu item not found');
    const nextHalfHalf = b.isHalfHalf ?? before.isHalfHalf;
    if (nextHalfHalf && (b.category ?? before.category) !== 'SIGNATURE_PIZZA') throw new HttpError(400, HALF_HALF_RULE);
    if (nextHalfHalf && before.sizes.some((s) => s.size === 'SLICE')) {
      throw new HttpError(409, 'Remove the Slice size first: a Half & Half is sold by the tray only');
    }
    const m = await tx.menuItem.update({
      where: { id },
      data: {
        name: b.name,
        category: b.category,
        description: b.description,
        imageUrl: b.imageUrl,
        isActive: b.isActive,
        isHalfHalf: b.isHalfHalf,
        needsKitchen: b.needsKitchen,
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

// DELETE /api/admin/menus/:id — hard delete, only while no order has ever contained the item.
// order_items.menu_item_id is ON DELETE RESTRICT: sold items stay (deactivate them instead) so order history is never touched.
// The recipe (BOM) rows go with the menu item (cascade). Audited with a full snapshot.
adminRouter.delete('/menus/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  await prisma
    .$transaction(async (tx) => {
      const menu = await tx.menuItem.findUnique({ where: { id }, include: menuInclude });
      if (!menu) throw new HttpError(404, 'Menu item not found');

      // Also counts Half & Half lines that used this item as one of their two flavours.
      const sold = await tx.orderItem.count({ where: { OR: [{ menuItemId: id }, { halfAMenuItemId: id }, { halfBMenuItemId: id }] } });
      if (sold > 0) {
        throw new HttpError(409, `"${menu.name}" appears in ${sold} past order line${sold === 1 ? '' : 's'}, so it cannot be deleted (order history must stay intact). Turn off Active to hide it from the POS instead.`);
      }

      await tx.menuItem.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          actorId: req.user!.id,
          action: 'MENU_UPDATE',
          entityType: 'MenuItem',
          entityId: id,
          reason: 'Deleted',
          metadata: { before: snapshot(menu), recipe: menu.recipeItems.map((r) => ({ ingredient: r.ingredient.name, qty: r.quantityRequired.toString() })) },
        },
      });
    })
    .catch(rethrowInUse(`This menu item is still referenced by other records. Turn off Active instead.`));
  res.json({ ok: true });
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
    if (menu.isHalfHalf) throw new HttpError(400, 'Half & Half has no recipe of its own: it uses the recipes of the two flavours the customer picks');
    const used = await tx.ingredient.findMany({ where: { id: { in: items.map((i) => i.ingredientId) } }, select: { name: true, type: true } });
    if (used.length !== items.length) throw new HttpError(400, 'Unknown ingredient in recipe');
    const notAllowed = used.find((i) => !usableInRecipe(i.type));
    if (notAllowed) throw new HttpError(400, `"${notAllowed.name}" is a ${TYPE_LABEL[notAllowed.type].toLowerCase()} item and cannot be used in a recipe`);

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

// PUT /api/admin/menus/:id/sizes — replaces the whole size/price table atomically.
// An item with no active size is sold at its plain price (drinks, add-ons). portionFactor scales the recipe:
// MEDIUM 1 = the recipe as written, SMALL e.g. 0.6, SLICE e.g. 0.125 (one eighth of a tray).
const sizesBody = z.object({
  sizes: z
    .array(
      z.object({
        size: z.enum(['SMALL', 'MEDIUM', 'SLICE']),
        price,
        portionFactor: z.number().positive().max(10),
        isActive: z.boolean(),
      }),
    )
    .max(3)
    .refine((rows) => new Set(rows.map((r) => r.size)).size === rows.length, 'Each size can only appear once'),
});

adminRouter.put('/menus/:id/sizes', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const { sizes } = sizesBody.parse(req.body);

  const updated = await prisma.$transaction(async (tx) => {
    const menu = await tx.menuItem.findUnique({ where: { id }, include: menuInclude });
    if (!menu) throw new HttpError(404, 'Menu item not found');
    if (menu.category !== 'SIGNATURE_PIZZA') throw new HttpError(400, 'Sizes are only available for signature pizzas');
    if (menu.isHalfHalf && sizes.some((s) => s.size === 'SLICE')) throw new HttpError(400, 'A Half & Half is sold by the tray only (no Slice)');

    await tx.menuItemSize.deleteMany({ where: { menuItemId: id } });
    await tx.menuItemSize.createMany({
      data: sizes.map((s) => ({ menuItemId: id, size: s.size, price: dec(s.price), portionFactor: new Prisma.Decimal(s.portionFactor.toFixed(4)), isActive: s.isActive })),
    });

    // Keep menu_items.price meaningful for reports/CSV: the Medium price, else the cheapest active size.
    const active = sizes.filter((s) => s.isActive);
    const reference = active.find((s) => s.size === 'MEDIUM') ?? active.sort((a, b) => a.price - b.price)[0];
    if (reference) await tx.menuItem.update({ where: { id }, data: { price: dec(reference.price) } });

    await tx.auditLog.create({
      data: {
        actorId: req.user!.id,
        action: 'MENU_UPDATE',
        entityType: 'MenuItem',
        entityId: id,
        reason: 'Sizes updated',
        metadata: {
          menu: menu.name,
          before: menu.sizes.map((s) => ({ size: s.size, price: s.price.toString(), portionFactor: s.portionFactor.toString(), isActive: s.isActive })),
          after: sizes,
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
  type: i.type,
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
  type: z.enum(INGREDIENT_TYPES).optional(), // omitted on create = RAW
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
    if (b.type && b.type !== before.type && !usableInRecipe(b.type)) {
      const inRecipes = await tx.recipeItem.findMany({ where: { ingredientId: id }, select: { menuItem: { select: { name: true } } } });
      if (inRecipes.length > 0) {
        throw new HttpError(409, `"${before.name}" is used in the recipe of: ${inRecipes.map((r) => r.menuItem.name).sort().join(', ')}. Remove it from those recipes before making it a ${TYPE_LABEL[b.type].toLowerCase()} item.`);
      }
    }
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

// DELETE /api/admin/ingredients/:id — hard delete only for an ingredient nothing refers to.
// recipe_items, inventory_batches and stock_transactions all reference it with ON DELETE RESTRICT:
// stock history is an audit trail, so an ingredient that has any is kept (mark it inactive instead).
adminRouter.delete('/ingredients/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  await prisma
    .$transaction(async (tx) => {
      const ing = await tx.ingredient.findUnique({ where: { id } });
      if (!ing) throw new HttpError(404, 'Ingredient not found');

      const usedBy = await tx.recipeItem.findMany({ where: { ingredientId: id }, select: { menuItem: { select: { name: true } } } });
      if (usedBy.length > 0) {
        const names = usedBy.map((r) => r.menuItem.name).sort((a, b) => a.localeCompare(b));
        throw new HttpError(409, `"${ing.name}" is used in the recipe of: ${names.join(', ')}. Remove it from those recipes first.`);
      }
      const [batches, movements] = await Promise.all([
        tx.inventoryBatch.count({ where: { ingredientId: id } }),
        tx.stockTransaction.count({ where: { ingredientId: id } }),
      ]);
      if (batches > 0 || movements > 0) {
        throw new HttpError(409, `"${ing.name}" has stock history (${batches} batch${batches === 1 ? '' : 'es'}, ${movements} movement${movements === 1 ? '' : 's'}) that must be kept for the audit trail. Untick Active to retire it instead.`);
      }

      await tx.ingredient.delete({ where: { id } });
      // No dedicated audit action for ingredient config; RECIPE_UPDATE on an Ingredient entity is the closest fit (same as PATCH).
      await tx.auditLog.create({
        data: { actorId: req.user!.id, action: 'RECIPE_UPDATE', entityType: 'Ingredient', entityId: id, reason: 'Deleted', metadata: { before: ingredientDto(ing) } },
      });
    })
    .catch(rethrowInUse('This ingredient is still referenced by other records. Untick Active instead.'));
  res.json({ ok: true });
});

// ---------- emergency stock adjust ---------------------------------------------------------

// GET /api/admin/stock/batches — live batches an admin may correct
adminRouter.get('/stock/batches', async (_req, res) => {
  const batches = await prisma.inventoryBatch.findMany({
    where: { status: 'ACTIVE' },
    include: { ingredient: { select: { name: true, unit: true, type: true } } },
    orderBy: [{ ingredient: { name: 'asc' } }, { expiresAt: 'asc' }],
  });
  res.json({
    batches: batches.map((b) => ({
      id: b.id,
      batchCode: b.batchCode,
      ingredientName: b.ingredient.name,
      type: b.ingredient.type,
      unit: b.ingredient.unit,
      remainingQuantity: b.remainingQuantity.toNumber(),
      expiresAt: b.expiresAt, // null = no expiry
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

/** FK violation (P2003) = a row was referenced between our check and the delete; report it as a 409. */
function rethrowInUse(message: string) {
  return (err: unknown): never => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw new HttpError(409, message);
    throw err;
  };
}

function rethrowDuplicate(message: string) {
  return (err: unknown): never => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new HttpError(409, message);
    throw err;
  };
}
