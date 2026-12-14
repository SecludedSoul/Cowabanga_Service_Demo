import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../lib/env';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { hashInviteToken } from '../lib/invite';
import { verifyLineIdToken } from '../services/line';
import { clearAuthCookie, setAuthCookie, signToken, verifyToken } from '../middleware/auth';

export const authRouter = Router();

const publicUser = { id: true, username: true, displayName: true, role: true } as const;

// --- tiny in-memory login throttle (demo scale; PINs are only 4 digits) -----------------
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map<string, { count: number; resetAt: number }>();

function throttleKey(ip: string | undefined, username: string) {
  return `${ip ?? 'unknown'}|${username.toLowerCase()}`;
}
function assertNotThrottled(key: string) {
  const entry = failures.get(key);
  if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
    throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
  }
}
function recordFailure(key: string) {
  const now = Date.now();
  const entry = failures.get(key);
  if (!entry || entry.resetAt <= now) failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else entry.count += 1;
}

// bcrypt.compare against this when the user does not exist, so timing doesn't reveal usernames.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function issueSession(res: import('express').Response, user: { id: string; role: any; displayName: string }) {
  setAuthCookie(res, signToken({ id: user.id, role: user.role, displayName: user.displayName }));
}

// POST /api/auth/login  { username, password } | { username, pin }
const loginSchema = z
  .object({
    username: z.string().trim().min(1),
    password: z.string().min(1).optional(),
    pin: z.string().regex(/^\d{4,8}$/).optional(),
  })
  .refine((v) => v.password || v.pin, { message: 'password or pin is required' });

authRouter.post('/login', async (req, res) => {
  const body = loginSchema.parse(req.body);
  const key = throttleKey(req.ip, body.username);
  assertNotThrottled(key);

  const user = await prisma.user.findUnique({ where: { username: body.username } });
  const secret = body.password ?? body.pin!;
  const hash = (body.password ? user?.passwordHash : user?.pinHash) ?? DUMMY_HASH;
  const ok = (await bcrypt.compare(secret, hash)) && !!user && user.isActive;

  if (!ok || !user) {
    recordFailure(key);
    throw new HttpError(401, 'Invalid username or credentials');
  }
  failures.delete(key);
  issueSession(res, user);
  res.json({ user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } });
});

authRouter.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', verifyToken, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: publicUser });
  res.json({ user });
});

// --- LINE LIFF ----------------------------------------------------------------------------

// POST /api/auth/liff  { idToken }  -> verifies the LIFF ID token with LINE, exchanges it for an app JWT
authRouter.post('/liff', async (req, res) => {
  const { idToken } = z.object({ idToken: z.string().min(1) }).parse(req.body);
  const lineUserId = await verifyLineIdToken(idToken);

  const user = await prisma.user.findUnique({ where: { lineUserId } });
  if (!user || !user.isActive) throw new HttpError(403, 'This LINE account is not linked to a staff account. Ask your manager for an invite link.');

  issueSession(res, user);
  res.json({ user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } });
});

// Demo / mock mode only: lets /liff/* run in a normal browser. Disabled unless LIFF_MOCK=true.
function requireLiffMock() {
  if (!env.liffMock) throw new HttpError(404, 'Not found');
}

authRouter.get('/liff-mock/staff', async (_req, res) => {
  requireLiffMock();
  const staff = await prisma.user.findMany({
    where: { isActive: true, lineUserId: { not: null } },
    select: { displayName: true, lineUserId: true, role: true },
    orderBy: { displayName: 'asc' },
  });
  res.json({ staff });
});

authRouter.post('/liff-mock', async (req, res) => {
  requireLiffMock();
  const { lineUserId } = z.object({ lineUserId: z.string().min(1) }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { lineUserId } });
  if (!user || !user.isActive) throw new HttpError(404, 'Unknown demo staff');
  issueSession(res, user);
  res.json({ user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } });
});

// --- Linking a LINE account to a staff account (invite link made in Admin > Staff) -------------------------------------

const linkBody = z.object({
  token: z.string().min(20).max(200),
  idToken: z.string().min(1).optional(),
  /** LIFF_MOCK only: a made-up LINE user id, so the whole flow can be tried in a normal browser. */
  mockLineUserId: z.string().min(3).max(100).optional(),
});

const INVALID_INVITE = 'This invite link is invalid or has expired. Ask your manager for a new one.';

async function findInvitee(token: string) {
  const user = await prisma.user.findUnique({ where: { inviteTokenHash: hashInviteToken(token) } });
  if (!user || !user.isActive || !user.inviteExpiresAt || user.inviteExpiresAt.getTime() < Date.now()) return null;
  return user;
}

// POST /api/auth/liff/link/check { token } -> whose invite this is, so the page can say "Link your LINE to <name>"
authRouter.post('/liff/link/check', async (req, res) => {
  const { token } = z.object({ token: z.string().min(20).max(200) }).parse(req.body);
  const key = throttleKey(req.ip, 'invite');
  assertNotThrottled(key);
  const user = await findInvitee(token);
  if (!user) {
    recordFailure(key);
    throw new HttpError(410, INVALID_INVITE);
  }
  res.json({ displayName: user.displayName, role: user.role, expiresAt: user.inviteExpiresAt });
});

// POST /api/auth/liff/link { token, idToken } -> links the LINE account of the ID token to the invited staff member and signs them in
authRouter.post('/liff/link', async (req, res) => {
  const body = linkBody.parse(req.body);
  const key = throttleKey(req.ip, 'invite');
  assertNotThrottled(key);

  let lineUserId: string;
  if (body.mockLineUserId) {
    requireLiffMock();
    lineUserId = body.mockLineUserId;
  } else if (body.idToken) {
    lineUserId = await verifyLineIdToken(body.idToken);
  } else {
    throw new HttpError(400, 'idToken is required');
  }

  const invitee = await findInvitee(body.token);
  if (!invitee) {
    recordFailure(key);
    throw new HttpError(410, INVALID_INVITE);
  }
  const taken = await prisma.user.findUnique({ where: { lineUserId }, select: { id: true } });
  if (taken && taken.id !== invitee.id) {
    throw new HttpError(409, 'This LINE account is already linked to another staff member. Ask the admin to unlink it first.');
  }

  const linked = await prisma
    .$transaction(async (tx) => {
      // The token is cleared in the same statement that checks it, so a link can only be used once even with two taps at once.
      const done = await tx.user.updateMany({
        where: { id: invitee.id, inviteTokenHash: hashInviteToken(body.token), isActive: true },
        data: { lineUserId, lineLinkedAt: new Date(), inviteTokenHash: null, inviteExpiresAt: null },
      });
      if (done.count !== 1) return false;
      await tx.auditLog.create({
        data: { actorId: invitee.id, action: 'STAFF_UPDATE', entityType: 'User', entityId: invitee.id, reason: 'LINE account linked', metadata: { displayName: invitee.displayName } },
      });
      return true;
    })
    .catch((err) => {
      if ((err as { code?: string }).code === 'P2002') throw new HttpError(409, 'This LINE account is already linked to another staff member. Ask the admin to unlink it first.');
      throw err;
    });
  if (!linked) {
    recordFailure(key);
    throw new HttpError(410, INVALID_INVITE);
  }

  issueSession(res, invitee);
  res.json({ user: { id: invitee.id, username: invitee.username, displayName: invitee.displayName, role: invitee.role } });
});
