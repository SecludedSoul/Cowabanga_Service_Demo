import { createHash, randomBytes } from 'node:crypto';

/** How long an invite link works. */
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

/** A fresh unguessable token (256 bits). It is shown once in the link and never stored: only its hash is. */
export const newInviteToken = () => randomBytes(32).toString('base64url');
export const hashInviteToken = (token: string) => createHash('sha256').update(token).digest('hex');
