import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../lib/env';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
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
  if (!env.lineLoginChannelId) throw new HttpError(503, 'LINE LIFF is not configured (VITE_LINE_LIFF_ID)');

  const verify = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: env.lineLoginChannelId }),
  });
  if (!verify.ok) throw new HttpError(401, 'LINE ID token verification failed');
  const claims = (await verify.json()) as { sub?: string };
  if (!claims.sub) throw new HttpError(401, 'LINE ID token has no subject');

  const user = await prisma.user.findUnique({ where: { lineUserId: claims.sub } });
  if (!user || !user.isActive) throw new HttpError(403, 'This LINE account is not registered as staff');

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
