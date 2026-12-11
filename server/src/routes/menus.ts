import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { requireRole, verifyToken } from '../middleware/auth';

export const menusRouter = Router();

// GET /api/menus — active menu for the POS grid.
menusRouter.get('/', verifyToken, requireRole(['CASHIER', 'MANAGER', 'OWNER', 'ADMIN', 'STAFF']), async (_req, res) => {
  const items = await prisma.menuItem.findMany({
    where: { isActive: true },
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
    })),
  });
});
