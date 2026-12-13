import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { requireRole, verifyToken } from '../middleware/auth';

export const menusRouter = Router();

// GET /api/menus — active menu for the POS grid.
menusRouter.get('/', verifyToken, requireRole(['CASHIER', 'MANAGER', 'OWNER', 'ADMIN', 'STAFF']), async (_req, res) => {
  const items = await prisma.menuItem.findMany({
    where: { isActive: true },
    include: { sizes: { where: { isActive: true }, orderBy: { size: 'asc' } } },
    orderBy: [{ category: 'asc' }, { price: 'desc' }, { name: 'asc' }],
  });
  res.json({
    menus: items.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      description: m.description,
      price: m.price.toNumber(),
      imageUrl: m.imageUrl,
      isHalfHalf: m.isHalfHalf,
      needsKitchen: m.needsKitchen,
      // Empty = sold at `price` (drinks, add-ons). Otherwise the POS asks for a size and prices from here.
      sizes: m.sizes.map((s) => ({ size: s.size, price: s.price.toNumber() })),
    })),
  });
});
