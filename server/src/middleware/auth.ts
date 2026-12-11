import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@prisma/client';
import { env } from '../lib/env';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';

export const AUTH_COOKIE = 'cb_token';
const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12h — one service day

export interface AuthUser {
  id: string;
  role: UserRole;
  displayName: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

interface TokenPayload {
  sub: string;
  role: UserRole;
  name: string;
}

export function signToken(user: AuthUser): string {
  const payload: TokenPayload = { sub: user.id, role: user.role, name: user.displayName };
  return jwt.sign(payload, env.jwtSecret, { expiresIn: TOKEN_TTL_SECONDS });
}

export function setAuthCookie(res: Response, token: string) {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    maxAge: TOKEN_TTL_SECONDS * 1000,
    path: '/',
  });
}

export function clearAuthCookie(res: Response) {
  res.clearCookie(AUTH_COOKIE, { path: '/' });
}

function extractToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length);
  return req.cookies?.[AUTH_COOKIE];
}

/**
 * Authenticates via HttpOnly cookie or `Authorization: Bearer`.
 * The role is re-read from the database on every request so a deactivated
 * user or a role change takes effect immediately instead of at token expiry.
 */
export async function verifyToken(req: Request, _res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) throw new HttpError(401, 'Authentication required');

  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, env.jwtSecret) as unknown as TokenPayload;
  } catch {
    throw new HttpError(401, 'Invalid or expired session');
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, role: true, displayName: true, isActive: true },
  });
  if (!user || !user.isActive) throw new HttpError(401, 'Account is not active');

  req.user = { id: user.id, role: user.role, displayName: user.displayName };
  next();
}

/** Must run after verifyToken. */
export function requireRole(allowed: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new HttpError(401, 'Authentication required');
    if (!allowed.includes(req.user.role)) throw new HttpError(403, 'You do not have permission to do this');
    next();
  };
}
