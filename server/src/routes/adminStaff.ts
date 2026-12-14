import { Prisma, type UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http';
import { INVITE_TTL_MS, hashInviteToken, newInviteToken } from '../lib/invite';
import { prisma } from '../lib/prisma';
import { appLink } from '../services/line';

/**
 * Admin > Staff: create / edit / deactivate staff accounts and manage their LINE link.
 * Mounted under /api/admin/staff, so it is already behind verifyToken + requireRole(['ADMIN','OWNER']).
 *
 *  - OWNER and ADMIN accounts are never edited here (shown read-only). An ADMIN can manage STAFF and CASHIER accounts;
 *    only the OWNER can create or edit MANAGER accounts (a manager sees sales), so an admin cannot grant themselves more access.
 *  - Nobody is ever deleted (orders, shifts and audit rows point at users): "deactivate" turns the account off.
 *  - STAFF sign in with LINE only (no username or password). CASHIER and MANAGER sign in with username + password / PIN.
 *  - Every change is written to the audit log (action STAFF_UPDATE). Invite tokens and password hashes never are.
 */
export const staffRouter = Router();

const MANAGED: UserRole[] = ['STAFF', 'CASHIER', 'MANAGER'];
const canManage = (actor: UserRole, target: UserRole) => (target === 'MANAGER' ? actor === 'OWNER' : target === 'STAFF' || target === 'CASHIER');

const staffSelect = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  isActive: true,
  passwordHash: true,
  pinHash: true,
  lineUserId: true,
  lineLinkedAt: true,
  inviteExpiresAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;
type StaffRow = Prisma.UserGetPayload<{ select: typeof staffSelect }>;

const dto = (u: StaffRow, actor: UserRole, actorId: string) => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  isActive: u.isActive,
  hasPassword: !!u.passwordHash,
  hasPin: !!u.pinHash,
  lineLinked: !!u.lineUserId,
  lineLinkedAt: u.lineLinkedAt,
  invitePendingUntil: u.inviteExpiresAt && u.inviteExpiresAt.getTime() > Date.now() ? u.inviteExpiresAt : null,
  /** false = shown read-only (owner/admin accounts, or a manager when the actor is not the owner) */
  editable: canManage(actor, u.role),
  isSelf: u.id === actorId,
});

const usernameRule = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,30}$/, 'Username: 3-30 letters, numbers, dot, dash or underscore');
const passwordRule = z.string().min(8, 'Password: at least 8 characters').max(100);
const pinRule = z.string().regex(/^\d{4,8}$/, 'PIN: 4 to 8 digits');

const audit = (tx: Prisma.TransactionClient, actorId: string, entityId: string, reason: string, metadata?: Prisma.InputJsonValue) =>
  tx.auditLog.create({ data: { actorId, action: 'STAFF_UPDATE', entityType: 'User', entityId, reason, metadata } });

const duplicateUsername = (err: unknown): never => {
  if ((err as { code?: string }).code === 'P2002') throw new HttpError(409, 'That username is already taken');
  throw err;
};

async function loadManaged(id: string, actor: UserRole, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const u = await db.user.findUnique({ where: { id }, select: staffSelect });
  if (!u) throw new HttpError(404, 'Staff member not found');
  if (!canManage(actor, u.role)) throw new HttpError(403, u.role === 'MANAGER' ? 'Only the owner can change a manager account' : 'This account cannot be changed here');
  return u;
}

// GET /api/admin/staff
staffRouter.get('/', async (req, res) => {
  const users = await prisma.user.findMany({ select: staffSelect, orderBy: [{ isActive: 'desc' }, { role: 'asc' }, { displayName: 'asc' }] });
  res.json({ staff: users.map((u) => dto(u, req.user!.role, req.user!.id)), creatableRoles: MANAGED.filter((r) => canManage(req.user!.role, r)) });
});

const createBody = z.object({
  displayName: z.string().trim().min(1).max(60),
  role: z.enum(['STAFF', 'CASHIER', 'MANAGER']),
  username: usernameRule.optional(),
  password: passwordRule.optional(),
  pin: pinRule.optional(),
});

// POST /api/admin/staff
staffRouter.post('/', async (req, res) => {
  const b = createBody.parse(req.body);
  const actor = req.user!;
  if (!canManage(actor.role, b.role)) throw new HttpError(403, 'Only the owner can create a manager account');
  if (b.role !== 'STAFF' && (!b.username || !b.password)) throw new HttpError(400, 'Cashier and manager accounts need a username and a password');

  const created = await prisma
    .$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          displayName: b.displayName,
          role: b.role,
          // STAFF sign in with LINE only: no username or password is stored for them.
          username: b.role === 'STAFF' ? null : b.username,
          passwordHash: b.role === 'STAFF' ? null : await bcrypt.hash(b.password!, 10),
          pinHash: b.role === 'STAFF' || !b.pin ? null : await bcrypt.hash(b.pin, 10),
        },
        select: staffSelect,
      });
      await audit(tx, actor.id, u.id, 'Account created', { displayName: u.displayName, role: u.role, username: u.username });
      return u;
    })
    .catch(duplicateUsername);
  res.status(201).json({ staff: dto(created, actor.role, actor.id) });
});

const patchBody = z
  .object({
    displayName: z.string().trim().min(1).max(60),
    role: z.enum(['STAFF', 'CASHIER', 'MANAGER']),
    isActive: z.boolean(),
    username: usernameRule,
    password: passwordRule,
    pin: pinRule,
  })
  .partial();

// PATCH /api/admin/staff/:id
staffRouter.patch('/:id', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const b = patchBody.parse(req.body);
  const actor = req.user!;
  if (id === actor.id && (b.isActive === false || (b.role && b.role !== actor.role))) {
    throw new HttpError(409, 'You cannot deactivate your own account or change your own role');
  }

  const updated = await prisma
    .$transaction(async (tx) => {
      const before = await loadManaged(id, actor.role, tx);
      if (b.role && !canManage(actor.role, b.role)) throw new HttpError(403, 'Only the owner can make someone a manager');
      if (b.username && before.username) throw new HttpError(400, 'The username cannot be changed once it is set');

      const role = b.role ?? before.role;
      const username = before.username ?? b.username ?? null;
      const passwordHash = b.password ? await bcrypt.hash(b.password, 10) : before.passwordHash;
      const pinHash = b.pin ? await bcrypt.hash(b.pin, 10) : before.pinHash;
      if (role !== 'STAFF' && (!username || !passwordHash)) throw new HttpError(400, 'Cashier and manager accounts need a username and a password: fill both in');
      const isActive = b.isActive ?? before.isActive;

      const after = await tx.user.update({
        where: { id },
        data: {
          displayName: b.displayName ?? before.displayName,
          role,
          isActive,
          username,
          passwordHash,
          pinHash,
          // A deactivated account cannot use an invite that is still open.
          ...(isActive ? {} : { inviteTokenHash: null, inviteExpiresAt: null }),
        },
        select: staffSelect,
      });
      const changed = (k: 'displayName' | 'role' | 'isActive' | 'username') => before[k] !== after[k];
      const parts = [
        changed('isActive') ? (after.isActive ? 'Reactivated' : 'Deactivated') : '',
        changed('role') ? `Role ${before.role} → ${after.role}` : '',
        changed('displayName') ? 'Name changed' : '',
        changed('username') ? 'Username set' : '',
        b.password ? 'Password reset' : '',
        b.pin ? 'PIN reset' : '',
      ].filter(Boolean);
      if (parts.length) {
        await audit(tx, actor.id, id, parts.join(', '), {
          before: { displayName: before.displayName, role: before.role, isActive: before.isActive, username: before.username },
          after: { displayName: after.displayName, role: after.role, isActive: after.isActive, username: after.username },
        });
      }
      return after;
    })
    .catch(duplicateUsername);
  res.json({ staff: dto(updated, actor.role, actor.id) });
});

// POST /api/admin/staff/:id/invite -> a one-time link (valid 24 h) that the staff member opens in LINE to link their account
staffRouter.post('/:id/invite', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const actor = req.user!;
  const token = newInviteToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

  const updated = await prisma.$transaction(async (tx) => {
    const u = await loadManaged(id, actor.role, tx);
    if (!u.isActive) throw new HttpError(409, 'This account is deactivated');
    if (u.lineUserId) throw new HttpError(409, 'This account already has a LINE account linked. Unlink it first if it is the wrong one.');
    // A new invite replaces any earlier one (the old link stops working).
    const after = await tx.user.update({ where: { id }, data: { inviteTokenHash: hashInviteToken(token), inviteExpiresAt: expiresAt }, select: staffSelect });
    await audit(tx, actor.id, id, 'LINE invite created');
    return after;
  });
  res.status(201).json({ link: appLink(`/liff/link?token=${token}`), expiresAt, staff: dto(updated, actor.role, actor.id) });
});

// POST /api/admin/staff/:id/unlink -> removes the LINE link (wrong person, lost phone) and cancels any open invite
staffRouter.post('/:id/unlink', async (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const actor = req.user!;
  const updated = await prisma.$transaction(async (tx) => {
    const u = await loadManaged(id, actor.role, tx);
    if (!u.lineUserId && !u.inviteExpiresAt) throw new HttpError(409, 'Nothing to unlink: no LINE account and no open invite');
    const after = await tx.user.update({
      where: { id },
      data: { lineUserId: null, lineLinkedAt: null, inviteTokenHash: null, inviteExpiresAt: null },
      select: staffSelect,
    });
    await audit(tx, actor.id, id, u.lineUserId ? 'LINE account unlinked' : 'LINE invite cancelled');
    return after;
  });
  res.json({ staff: dto(updated, actor.role, actor.id) });
});
