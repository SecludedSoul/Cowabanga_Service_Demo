/**
 * One-off catalogue sync between two databases (typically: local dev -> production).
 *
 *   export:  tsx prisma/catalog-sync.ts export            (reads DATABASE_URL, writes prisma/catalog.json)
 *   sync:    tsx prisma/catalog-sync.ts sync              (DRY RUN: only prints what it would change)
 *            tsx prisma/catalog-sync.ts sync --apply      (really writes, in one transaction)
 *
 * What it syncs (matched by NAME, additive and conservative):
 *   - ingredient kind (RAW/PREP/RESALE/SUPPLY) for ingredients that already exist
 *   - pizza size rows (price, portion factor, active) for menu items that exist and have NO size rows yet.
 *     The Medium price is the target's CURRENT menu price, so existing prices are kept.
 *   - menu items missing from the target (pizzas, drinks, add-ons, Half & Half) are created with their
 *     sizes and, where the ingredient exists in the target, their recipe
 *
 *   replace: tsx prisma/catalog-sync.ts replace [--apply]  (ONE-OFF, destructive for the catalogue only)
 *     Makes the target's menu items and ingredients equal to the snapshot (every field, sizes, recipes):
 *     - snapshot items are created or overwritten by name
 *     - target menus/ingredients NOT in the snapshot are deleted, or, when order history / stock history
 *       references them (foreign keys forbid deleting), switched to inactive
 *     Users, orders, order lines, stock batches and transactions, shifts and audit logs are never touched.
 *     Dry run by default.
 *
 * (sync) It never changes existing menu prices, names, existing size rows, existing add-ons, stock, orders or users,
 * and never prints DATABASE_URL. Test rows (name starting "ZZ ") are skipped.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, Prisma, IngredientType, MenuCategory, PizzaSize } from '@prisma/client';

const FILE = join(__dirname, 'catalog.json');
const prisma = new PrismaClient();
const isTest = (name: string) => name.startsWith('ZZ ');

interface Snapshot {
  exportedAt: string;
  ingredients: Array<{
    name: string;
    type: IngredientType;
    unit: string;
    minStockThreshold: string;
    defaultShelfLifeDays: number;
    alertBeforeExpiryDays: number;
    isActive: boolean;
  }>;
  menus: Array<{
    name: string;
    category: MenuCategory;
    description: string | null;
    price: string;
    isHalfHalf: boolean;
    /** Missing in snapshots exported before 2026-12-14: treated as "leave the target as it is" / true for new rows. */
    needsKitchen?: boolean;
    imageUrl: string | null;
    isActive: boolean;
    sizes: Array<{ size: PizzaSize; price: string; portionFactor: string; isActive: boolean }>;
    recipe: Array<{ ingredient: string; quantity: string }>;
  }>;
}

async function exportCatalog() {
  const [ingredients, menus] = await Promise.all([
    prisma.ingredient.findMany({ orderBy: { name: 'asc' } }),
    prisma.menuItem.findMany({ include: { sizes: true, recipeItems: { include: { ingredient: true } } }, orderBy: { name: 'asc' } }),
  ]);
  const snap: Snapshot = {
    exportedAt: new Date().toISOString(),
    ingredients: ingredients.filter((i) => !isTest(i.name)).map((i) => ({
      name: i.name,
      type: i.type,
      unit: i.unit,
      minStockThreshold: i.minStockThreshold.toString(),
      defaultShelfLifeDays: i.defaultShelfLifeDays,
      alertBeforeExpiryDays: i.alertBeforeExpiryDays,
      isActive: i.isActive,
    })),
    menus: menus
      .filter((m) => !isTest(m.name))
      .map((m) => ({
        name: m.name,
        category: m.category,
        description: m.description,
        price: m.price.toString(),
        isHalfHalf: m.isHalfHalf,
        needsKitchen: m.needsKitchen,
        imageUrl: m.imageUrl,
        isActive: m.isActive,
        sizes: m.sizes.map((s) => ({ size: s.size, price: s.price.toString(), portionFactor: s.portionFactor.toString(), isActive: s.isActive })),
        recipe: m.recipeItems.map((r) => ({ ingredient: r.ingredient.name, quantity: r.quantityRequired.toString() })),
      })),
  };
  writeFileSync(FILE, JSON.stringify(snap, null, 2) + '\n');
  console.log(`Exported ${snap.ingredients.length} ingredients and ${snap.menus.length} menu items to prisma/catalog.json`);
}

async function sync(apply: boolean) {
  const snap = JSON.parse(readFileSync(FILE, 'utf8')) as Snapshot;
  const [ingredients, menus] = await Promise.all([
    prisma.ingredient.findMany(),
    prisma.menuItem.findMany({ include: { sizes: true } }),
  ]);
  const ingByName = new Map(ingredients.map((i) => [i.name, i]));
  const menuByName = new Map(menus.map((m) => [m.name, m]));
  const log: string[] = [];
  const skipped: string[] = [];
  const ops: Array<(tx: Prisma.TransactionClient) => Promise<unknown>> = [];

  // 1. ingredient kinds
  for (const s of snap.ingredients) {
    const t = ingByName.get(s.name);
    if (!t) { skipped.push(`ingredient not in target: ${s.name}`); continue; }
    if (t.type !== s.type) {
      log.push(`ingredient kind  ${s.name}: ${t.type} -> ${s.type}`);
      ops.push((tx) => tx.ingredient.update({ where: { id: t.id }, data: { type: s.type } }));
    }
  }

  for (const s of snap.menus) {
    const t = menuByName.get(s.name);

    // 2. sizes for existing items without size rows (keeps the existing price for Medium)
    if (t && !s.isHalfHalf && s.category === 'SIGNATURE_PIZZA' && s.sizes.length) {
      if (t.sizes.length) { skipped.push(`sizes already set, left alone: ${s.name}`); continue; }
      for (const z of s.sizes) {
        const price = z.size === 'MEDIUM' ? t.price.toString() : z.price;
        log.push(`size             ${s.name} ${z.size}: ${price}฿ x${z.portionFactor}${z.isActive ? '' : ' (inactive)'}${z.size === 'MEDIUM' ? ' [kept current price]' : ''}`);
        ops.push((tx) => tx.menuItemSize.create({ data: { menuItemId: t.id, size: z.size, price, portionFactor: z.portionFactor, isActive: z.isActive } }));
      }
      continue;
    }

    // 3. menu items missing in the target: create (price = the snapshot price, since there is no current one to keep)
    if (!t) {
      const missing = s.recipe.filter((r) => !ingByName.has(r.ingredient));
      const kind = s.isHalfHalf ? 'Half & Half' : s.category === 'ADD_ON' ? 'add-on' : s.category === 'DRINK' ? 'drink' : 'pizza';
      log.push(`new ${kind}  ${s.name}: ${s.price}฿${s.sizes.length ? ` [${s.sizes.map((z) => ({ SMALL: 'S', MEDIUM: 'M', SLICE: 'Slice' } as const)[z.size] + z.price).join(' ')}]` : ''}${s.recipe.length ? `, recipe ${s.recipe.map((r) => `${r.ingredient} ${r.quantity}`).join(', ')}` : ''}`);
      if (missing.length) skipped.push(`${s.name}: recipe ingredient not in target, left out: ${missing.map((m) => m.ingredient).join(', ')}`);
      ops.push(async (tx) => {
        const created = await tx.menuItem.create({
          data: {
            name: s.name,
            category: s.category,
            description: s.description,
            price: s.price,
            isHalfHalf: s.isHalfHalf,
            needsKitchen: s.needsKitchen,
            sizes: { create: s.sizes.map((z) => ({ size: z.size, price: z.price, portionFactor: z.portionFactor, isActive: z.isActive })) },
          },
        });
        for (const r of s.recipe) {
          const ing = ingByName.get(r.ingredient);
          if (ing) await tx.recipeItem.create({ data: { menuItemId: created.id, ingredientId: ing.id, quantityRequired: r.quantity } });
        }
      });
    }
  }

  console.log(apply ? 'APPLYING:' : 'DRY RUN (nothing is written; add --apply to write):');
  console.log(log.length ? log.map((l) => '  + ' + l).join('\n') : '  nothing to change');
  if (skipped.length) console.log('Skipped:\n' + skipped.map((l) => '  - ' + l).join('\n'));
  if (apply && ops.length) {
    await prisma.$transaction(async (tx) => { for (const op of ops) await op(tx); });
    console.log(`Done: ${ops.length} change(s) written.`);
  }
}

async function replace(apply: boolean) {
  const snap = JSON.parse(readFileSync(FILE, 'utf8')) as Snapshot;
  const keepMenus = new Set(snap.menus.map((m) => m.name));
  const keepIngs = new Set(snap.ingredients.map((i) => i.name));
  const [menus, ingredients] = await Promise.all([
    prisma.menuItem.findMany({ include: { _count: { select: { orderItems: true, halfAOrderItems: true, halfBOrderItems: true } } } }),
    prisma.ingredient.findMany({ include: { _count: { select: { batches: true, stockTransactions: true } } } }),
  ]);
  const menuRefs = (m: (typeof menus)[number]) => m._count.orderItems + m._count.halfAOrderItems + m._count.halfBOrderItems;
  const oldMenus = menus.filter((m) => !keepMenus.has(m.name));
  const oldIngs = ingredients.filter((i) => !keepIngs.has(i.name));
  const menuDelete = oldMenus.filter((m) => menuRefs(m) === 0);
  const menuHide = oldMenus.filter((m) => menuRefs(m) > 0);
  const ingDelete = oldIngs.filter((i) => i._count.batches + i._count.stockTransactions === 0);
  const ingHide = oldIngs.filter((i) => i._count.batches + i._count.stockTransactions > 0);
  const existingMenus = new Set(menus.map((m) => m.name));
  const existingIngs = new Set(ingredients.map((i) => i.name));

  console.log(apply ? 'REPLACING catalogue:' : 'DRY RUN (nothing is written; add --apply to write):');
  console.log(`Menus in target now: ${menus.length}; ingredients: ${ingredients.length}`);
  console.log(`Menus   delete (${menuDelete.length}): ${menuDelete.map((m) => m.name).join(', ') || '-'}`);
  console.log(`Menus   hide, they have order history (${menuHide.length}): ${menuHide.map((m) => `${m.name} (${menuRefs(m)} lines)`).join(', ') || '-'}`);
  console.log(`Ingred. delete (${ingDelete.length}): ${ingDelete.map((i) => i.name).join(', ') || '-'}`);
  console.log(`Ingred. hide, they have stock history (${ingHide.length}): ${ingHide.map((i) => i.name).join(', ') || '-'}`);
  console.log(`Menus   overwrite ${snap.menus.filter((m) => existingMenus.has(m.name)).length}, create ${snap.menus.filter((m) => !existingMenus.has(m.name)).length}`);
  console.log(`Ingred. overwrite ${snap.ingredients.filter((i) => existingIngs.has(i.name)).length}, create ${snap.ingredients.filter((i) => !existingIngs.has(i.name)).length}`);
  if (!apply) return;

  await prisma.$transaction(
    async (tx) => {
      // 1. old menus lose their recipes (so their ingredients are free to go); then delete or hide them
      await tx.recipeItem.deleteMany({ where: { menuItemId: { in: oldMenus.map((m) => m.id) } } });
      await tx.menuItem.deleteMany({ where: { id: { in: menuDelete.map((m) => m.id) } } });
      await tx.menuItem.updateMany({ where: { id: { in: menuHide.map((m) => m.id) } }, data: { isActive: false } });

      // 2. ingredients: overwrite/create the snapshot ones, remove or hide the rest
      const ingId = new Map<string, string>();
      for (const i of snap.ingredients) {
        const data = {
          type: i.type,
          unit: i.unit,
          minStockThreshold: i.minStockThreshold,
          defaultShelfLifeDays: i.defaultShelfLifeDays,
          alertBeforeExpiryDays: i.alertBeforeExpiryDays,
          isActive: i.isActive,
        };
        const row = await tx.ingredient.upsert({ where: { name: i.name }, update: data, create: { name: i.name, ...data } });
        ingId.set(i.name, row.id);
      }
      await tx.ingredient.deleteMany({ where: { id: { in: ingDelete.map((i) => i.id) } } });
      await tx.ingredient.updateMany({ where: { id: { in: ingHide.map((i) => i.id) } }, data: { isActive: false } });

      // 3. menus: overwrite/create, then rebuild sizes and recipe from the snapshot
      for (const m of snap.menus) {
        const data = { category: m.category, description: m.description, price: m.price, isHalfHalf: m.isHalfHalf, imageUrl: m.imageUrl, isActive: m.isActive, needsKitchen: m.needsKitchen };
        const row = await tx.menuItem.upsert({ where: { name: m.name }, update: data, create: { name: m.name, ...data } });
        await tx.menuItemSize.deleteMany({ where: { menuItemId: row.id } });
        await tx.recipeItem.deleteMany({ where: { menuItemId: row.id } });
        if (m.sizes.length) {
          await tx.menuItemSize.createMany({ data: m.sizes.map((z) => ({ menuItemId: row.id, size: z.size, price: z.price, portionFactor: z.portionFactor, isActive: z.isActive })) });
        }
        const lines = m.recipe.flatMap((r) => (ingId.has(r.ingredient) ? [{ menuItemId: row.id, ingredientId: ingId.get(r.ingredient)!, quantityRequired: r.quantity }] : []));
        if (lines.length) await tx.recipeItem.createMany({ data: lines });
      }
    },
    { timeout: 60_000 },
  );
  console.log('Done.');
}

const [mode, flag] = process.argv.slice(2);
const run =
  mode === 'export' ? exportCatalog()
  : mode === 'sync' ? sync(flag === '--apply')
  : mode === 'replace' ? replace(flag === '--apply')
  : Promise.reject(new Error('usage: export | sync [--apply] | replace [--apply]'));
run.catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
