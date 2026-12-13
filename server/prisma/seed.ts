import { PrismaClient, UserRole, MenuCategory, IngredientType, PizzaSize, ShiftDuty, StockTxType } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('🍕 Seeding Cowabunga Bangkok Demo DB...');

  const defaultPass = await bcrypt.hash('cowabunga123', 10);
  const defaultPin = await bcrypt.hash('1234', 10);

  // 1. Seed Users (ครบทุก Role ตาม RBAC)
  const owner = await prisma.user.upsert({
    where: { username: 'owner' },
    update: {},
    create: {
      username: 'owner',
      passwordHash: defaultPass,
      displayName: 'Cowan (Owner)',
      role: UserRole.OWNER,
    },
  });

  const manager = await prisma.user.upsert({
    where: { username: 'manager' },
    update: {},
    create: {
      username: 'manager',
      passwordHash: defaultPass,
      displayName: 'Somchai (Manager)',
      role: UserRole.MANAGER,
    },
  });

  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      passwordHash: defaultPass,
      displayName: 'Admin Master',
      role: UserRole.ADMIN,
    },
  });

  const cashier = await prisma.user.upsert({
    where: { username: 'cashier1' },
    update: {},
    create: {
      username: 'cashier1',
      passwordHash: defaultPass,
      pinHash: defaultPin,
      displayName: 'Mint N. (Cashier)',
      role: UserRole.CASHIER,
    },
  });

  const headChef = await prisma.user.upsert({
    where: { username: 'staff_head' },
    update: {},
    create: {
      username: 'staff_head',
      passwordHash: defaultPass,
      lineUserId: 'U_DEMO_HEADSHIFT_001', // เปลี่ยนเป็น LINE User ID จริงตอนต่อ LIFF
      displayName: 'Beam S. (HeadShift)',
      role: UserRole.STAFF,
    },
  });

  const lineCook = await prisma.user.upsert({
    where: { username: 'staff_cook' },
    update: {},
    create: {
      username: 'staff_cook',
      passwordHash: defaultPass,
      lineUserId: 'U_DEMO_LINECOOK_002',
      displayName: 'Top P. (Line Cook)',
      role: UserRole.STAFF,
    },
  });

  // 2. Seed Ingredients (พร้อม Shelf-Life และเกณฑ์แจ้งเตือน)
  // type: RAW = bought ingredient, PREP = made in-house from RAW (dough, sauces, dips),
  //       RESALE = bought and sold as-is, SUPPLY = consumables (no expiry, never in a recipe).
  const { RAW, PREP, RESALE, SUPPLY } = IngredientType;
  const ingredientData = [
    { name: '72h Sourdough Ball', unit: 'ball', minStockThreshold: 20, defaultShelfLifeDays: 3, alertBeforeExpiryDays: 1, type: PREP },
    { name: 'San Marzano Tomato Sauce', unit: 'g', minStockThreshold: 2000, defaultShelfLifeDays: 5, alertBeforeExpiryDays: 2, type: PREP },
    { name: 'Fior di Latte Mozzarella', unit: 'g', minStockThreshold: 1500, defaultShelfLifeDays: 4, alertBeforeExpiryDays: 2, type: RAW },
    { name: 'Pepperoni Slices', unit: 'g', minStockThreshold: 800, defaultShelfLifeDays: 14, alertBeforeExpiryDays: 3, type: RAW },
    { name: 'Spicy Basil Chicken Mix', unit: 'g', minStockThreshold: 600, defaultShelfLifeDays: 2, alertBeforeExpiryDays: 1, type: PREP },
    { name: 'Smoked Ham & Pineapple', unit: 'g', minStockThreshold: 600, defaultShelfLifeDays: 4, alertBeforeExpiryDays: 2, type: RAW },
    { name: 'Fresh Basil & Roasted Veggies', unit: 'g', minStockThreshold: 400, defaultShelfLifeDays: 3, alertBeforeExpiryDays: 1, type: RAW },
    { name: 'Yuzu Craft Soda Bottle', unit: 'bottle', minStockThreshold: 12, defaultShelfLifeDays: 90, alertBeforeExpiryDays: 14, type: RESALE },
    { name: 'Spicy Honey Sauce', unit: 'g', minStockThreshold: 300, defaultShelfLifeDays: 30, alertBeforeExpiryDays: 5, type: PREP },
    // One example of each kind of real-world item, so every tab in /admin has something in it. Not used by any recipe yet:
    // flour and tomato cans are the inputs of the PREP items above (production batches are a planned next step).
    { name: '00 Flour', unit: 'kg', minStockThreshold: 10, defaultShelfLifeDays: 180, alertBeforeExpiryDays: 14, type: RAW },
    { name: 'San Marzano Tomato Can', unit: 'can', minStockThreshold: 12, defaultShelfLifeDays: 365, alertBeforeExpiryDays: 30, type: RAW },
    { name: 'Drinking Water Bottle', unit: 'bottle', minStockThreshold: 24, defaultShelfLifeDays: 365, alertBeforeExpiryDays: 30, type: RESALE },
    { name: 'Pizza Box (Medium)', unit: 'pcs', minStockThreshold: 30, defaultShelfLifeDays: 3650, alertBeforeExpiryDays: 0, type: SUPPLY },
    { name: 'Trash Bag', unit: 'pcs', minStockThreshold: 20, defaultShelfLifeDays: 3650, alertBeforeExpiryDays: 0, type: SUPPLY },
    { name: 'Dish Sponge', unit: 'pcs', minStockThreshold: 6, defaultShelfLifeDays: 3650, alertBeforeExpiryDays: 0, type: SUPPLY },
  ];

  const ingredients: Record<string, string> = {};
  for (const ing of ingredientData) {
    const saved = await prisma.ingredient.upsert({
      where: { name: ing.name },
      update: {},
      create: ing,
    });
    ingredients[ing.name] = saved.id;
  }

  // 3. Seed Menu Items (เมนูหลักของ Cowabunga Bangkok)
  const menuData = [
    { name: 'Margherita', category: MenuCategory.SIGNATURE_PIZZA, price: 320, description: 'San Marzano tomato, Fior di Latte, fresh basil' },
    { name: 'Cowabunga', category: MenuCategory.SIGNATURE_PIZZA, price: 390, description: 'House signature double cheese & pepperoni special' },
    { name: 'Pepperoni+', category: MenuCategory.SIGNATURE_PIZZA, price: 370, description: 'Extra pepperoni slices with spicy honey drizzle' },
    { name: 'Spicy Basil Chicken Pizza', category: MenuCategory.SIGNATURE_PIZZA, price: 340, description: 'Thai-inspired spicy basil chicken & mozzarella' },
    { name: 'Pepperoni', category: MenuCategory.SIGNATURE_PIZZA, price: 340, description: 'Classic New York style pepperoni & mozzarella' },
    { name: 'Hawaiian', category: MenuCategory.SIGNATURE_PIZZA, price: 350, description: 'Smoked ham, sweet pineapple & mozzarella' },
    { name: 'Pizza GG', category: MenuCategory.SIGNATURE_PIZZA, price: 340, description: 'Meatless garden greens & roasted vegetables' },
    { name: 'Yuzu Craft Soda', category: MenuCategory.DRINK, price: 85, description: 'Chilled craft yuzu sparkling soda', needsKitchen: false },
    { name: 'Spicy Honey Dip', category: MenuCategory.ADD_ON, price: 45, description: 'House-infused chili honey dipping cup' },
    { name: 'Extra Mozzarella', category: MenuCategory.ADD_ON, price: 60, description: 'Extra Fior di Latte on top' },
    { name: 'Drinking Water', category: MenuCategory.DRINK, price: 20, description: 'Chilled drinking water, 600 ml', needsKitchen: false },
  ];

  const menus: Record<string, string> = {};
  for (const m of menuData) {
    const saved = await prisma.menuItem.upsert({
      where: { name: m.name },
      update: {},
      create: m,
    });
    menus[m.name] = saved.id;
  }

  // 3b. Pizza sizes (ถาดเล็ก / ถาดกลาง / Slice) + Half & Half.
  //     PLACEHOLDER prices/portions: MEDIUM = the menu price above, SMALL ~70%, SLICE ~30% (rounded to 10 THB).
  //     portionFactor scales the recipe: MEDIUM 1 = recipe as written, SMALL 0.6, SLICE 0.125 (1/8 tray).
  //     Half & Half is priced like any other item (set per size in /admin), here at the highest pizza price.
  //     upsert with an empty update, so re-running the seed never overwrites prices edited in /admin.
  const roundTo = (n: number, step: number) => Math.round(n / step) * step;
  const PORTION: Record<PizzaSize, number> = { SMALL: 0.6, MEDIUM: 1, SLICE: 0.125 };
  const sizeRows = (medium: number, sizes: PizzaSize[]) =>
    sizes.map((size) => ({
      size,
      portionFactor: PORTION[size],
      price: size === 'MEDIUM' ? medium : size === 'SMALL' ? roundTo(medium * 0.7, 10) : roundTo(medium * 0.3, 10),
    }));
  const upsertSizes = async (menuItemId: string, rows: ReturnType<typeof sizeRows>) => {
    for (const r of rows) {
      await prisma.menuItemSize.upsert({
        where: { menuItemId_size: { menuItemId, size: r.size } },
        update: {},
        create: { menuItemId, ...r },
      });
    }
  };
  const pizzaMenus = menuData.filter((m) => m.category === MenuCategory.SIGNATURE_PIZZA);
  for (const p of pizzaMenus) await upsertSizes(menus[p.name], sizeRows(p.price, ['SMALL', 'MEDIUM', 'SLICE']));

  const topPrice = Math.max(...pizzaMenus.map((p) => p.price));
  const halfHalf = await prisma.menuItem.upsert({
    where: { name: 'Half & Half' },
    update: {},
    create: {
      name: 'Half & Half',
      category: MenuCategory.SIGNATURE_PIZZA,
      price: topPrice,
      description: 'Pick any two pizzas, one flavour on each half',
      isHalfHalf: true,
    },
  });
  menus['Half & Half'] = halfHalf.id;
  await upsertSizes(halfHalf.id, sizeRows(topPrice, ['SMALL', 'MEDIUM']));

  // 4. Seed Recipe BOM (สูตรตัดสต็อกอัตโนมัติ)
  const recipeMappings: Array<[string, string, number]> = [
    ['Margherita', '72h Sourdough Ball', 1],
    ['Margherita', 'San Marzano Tomato Sauce', 80],
    ['Margherita', 'Fior di Latte Mozzarella', 100],
    ['Margherita', 'Fresh Basil & Roasted Veggies', 15],

    ['Cowabunga', '72h Sourdough Ball', 1],
    ['Cowabunga', 'San Marzano Tomato Sauce', 80],
    ['Cowabunga', 'Fior di Latte Mozzarella', 130],
    ['Cowabunga', 'Pepperoni Slices', 60],

    ['Pepperoni+', '72h Sourdough Ball', 1],
    ['Pepperoni+', 'San Marzano Tomato Sauce', 80],
    ['Pepperoni+', 'Fior di Latte Mozzarella', 100],
    ['Pepperoni+', 'Pepperoni Slices', 75],
    ['Pepperoni+', 'Spicy Honey Sauce', 15],

    ['Spicy Basil Chicken Pizza', '72h Sourdough Ball', 1],
    ['Spicy Basil Chicken Pizza', 'San Marzano Tomato Sauce', 70],
    ['Spicy Basil Chicken Pizza', 'Fior di Latte Mozzarella', 90],
    ['Spicy Basil Chicken Pizza', 'Spicy Basil Chicken Mix', 90],

    ['Pepperoni', '72h Sourdough Ball', 1],
    ['Pepperoni', 'San Marzano Tomato Sauce', 80],
    ['Pepperoni', 'Fior di Latte Mozzarella', 100],
    ['Pepperoni', 'Pepperoni Slices', 50],

    ['Hawaiian', '72h Sourdough Ball', 1],
    ['Hawaiian', 'San Marzano Tomato Sauce', 80],
    ['Hawaiian', 'Fior di Latte Mozzarella', 100],
    ['Hawaiian', 'Smoked Ham & Pineapple', 90],

    ['Pizza GG', '72h Sourdough Ball', 1],
    ['Pizza GG', 'San Marzano Tomato Sauce', 80],
    ['Pizza GG', 'Fior di Latte Mozzarella', 90],
    ['Pizza GG', 'Fresh Basil & Roasted Veggies', 80],

    ['Yuzu Craft Soda', 'Yuzu Craft Soda Bottle', 1],
    ['Spicy Honey Dip', 'Spicy Honey Sauce', 30],
    ['Extra Mozzarella', 'Fior di Latte Mozzarella', 50],
    ['Drinking Water', 'Drinking Water Bottle', 1], // RESALE: sold as-is, 1 bottle per sale
  ];

  for (const [menuName, ingName, qty] of recipeMappings) {
    await prisma.recipeItem.upsert({
      where: {
        menuItemId_ingredientId: {
          menuItemId: menus[menuName],
          ingredientId: ingredients[ingName],
        },
      },
      update: { quantityRequired: qty },
      create: {
        menuItemId: menus[menuName],
        ingredientId: ingredients[ingName],
        quantityRequired: qty,
      },
    });
  }

  // 5. Seed Initial Inventory Batches (ใส่ล็อตใกล้หมดอายุไว้โชว์ Alert บน Dashboard/LIFF)
  //    Per ingredient and only when it has no batch yet, so re-running never duplicates stock.
  //    expDays null = never expires (supplies).
  const daysFromNow = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const starterBatches: Array<{ ing: string; code: string; qty: number; expDays: number | null }> = [
    { ing: '72h Sourdough Ball', code: 'DOUGH-DEMO-01', qty: 45, expDays: 1 }, // Expiring Soon
    { ing: 'San Marzano Tomato Sauce', code: 'SAUCE-DEMO-01', qty: 5000, expDays: 4 },
    { ing: 'Fior di Latte Mozzarella', code: 'MOZZ-DEMO-01', qty: 1200, expDays: 1 }, // Low Stock + Expiring Soon
    { ing: 'Pepperoni Slices', code: 'PEPP-DEMO-01', qty: 2500, expDays: 10 },
    { ing: 'Spicy Basil Chicken Mix', code: 'CHICK-DEMO-01', qty: 900, expDays: 1 }, // Expiring Soon
    { ing: 'Smoked Ham & Pineapple', code: 'HAM-DEMO-01', qty: 1500, expDays: 3 },
    { ing: 'Fresh Basil & Roasted Veggies', code: 'VEG-DEMO-01', qty: 350, expDays: 1 }, // Low Stock + Expiring Soon
    { ing: 'Yuzu Craft Soda Bottle', code: 'YUZU-DEMO-01', qty: 36, expDays: 60 },
    { ing: 'Spicy Honey Sauce', code: 'HONEY-DEMO-01', qty: 800, expDays: 20 },
    { ing: '00 Flour', code: 'FLOUR-DEMO-01', qty: 25, expDays: 120 },
    { ing: 'San Marzano Tomato Can', code: 'TOMCAN-DEMO-01', qty: 24, expDays: 300 },
    { ing: 'Drinking Water Bottle', code: 'WATER-DEMO-01', qty: 48, expDays: 200 },
    { ing: 'Pizza Box (Medium)', code: 'BOX-DEMO-01', qty: 60, expDays: null },
    { ing: 'Trash Bag', code: 'BAG-DEMO-01', qty: 50, expDays: null },
    { ing: 'Dish Sponge', code: 'SPONGE-DEMO-01', qty: 4, expDays: null }, // Low Stock (supplies tab)
  ];

  for (const b of starterBatches) {
    if ((await prisma.inventoryBatch.count({ where: { ingredientId: ingredients[b.ing] } })) > 0) continue;
    const batch = await prisma.inventoryBatch.create({
      data: {
        ingredientId: ingredients[b.ing],
        batchCode: b.code,
        initialQuantity: b.qty,
        remainingQuantity: b.qty,
        expiresAt: b.expDays === null ? null : daysFromNow(b.expDays),
        receivedById: admin.id,
      },
    });

    await prisma.stockTransaction.create({
      data: {
        ingredientId: ingredients[b.ing],
        batchId: batch.id,
        type: StockTxType.STOCK_IN,
        quantityDelta: b.qty,
        reason: 'Initial demo stock seed',
        actorId: admin.id,
      },
    });
  }

  // 6. Seed this week's shifts (Asia/Bangkok calendar). shifts.shift_date is a DATE holding the
  //    Bangkok calendar day (as UTC midnight); start/end are real UTC instants of 16:00-00:00 BKK.
  const BKK_MS = 7 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const bangkokDay = (d: Date) => new Date(Math.floor((d.getTime() + BKK_MS) / DAY_MS) * DAY_MS); // UTC midnight of BKK date
  const atBangkok = (day: Date, hour: number) => new Date(day.getTime() + hour * 60 * 60 * 1000 - BKK_MS);

  // 6a. Repair rows from the first seed run, which stored the UTC date instead of the Bangkok date.
  const existingShifts = await prisma.shift.findMany({ select: { id: true, shiftDate: true, startTime: true } });
  for (const s of existingShifts) {
    const correct = bangkokDay(s.startTime);
    if (s.shiftDate.getTime() !== correct.getTime()) {
      await prisma.shift.update({ where: { id: s.id }, data: { shiftDate: correct } });
    }
  }

  // 6b. Make sure every day of the current Mon-Sun week has a roster (only fills empty days).
  const todayBkk = bangkokDay(new Date());
  const mondayOffset = (todayBkk.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  const monday = new Date(todayBkk.getTime() - mondayOffset * DAY_MS);
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday.getTime() + i * DAY_MS);
    if ((await prisma.shift.count({ where: { shiftDate: day } })) > 0) continue;

    const beamIsHead = i !== 2 && i !== 6; // Wed & Sun: Top P. is HeadShift instead
    const start = atBangkok(day, 16);
    const end = atBangkok(day, 24);
    await prisma.shift.createMany({
      data: [
        { staffId: headChef.id, shiftDate: day, startTime: start, endTime: end, duty: ShiftDuty.LINE_COOK, isHeadShift: beamIsHead, createdById: manager.id },
        { staffId: lineCook.id, shiftDate: day, startTime: start, endTime: end, duty: ShiftDuty.LINE_COOK, isHeadShift: !beamIsHead, createdById: manager.id },
        { staffId: cashier.id, shiftDate: day, startTime: start, endTime: end, duty: ShiftDuty.CASHIER, isHeadShift: false, createdById: manager.id },
      ],
    });
  }

  console.log('✅ Seed completed! Default web accounts: owner / manager / admin / cashier1 (pass: cowabunga123, PIN: 1234)');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });