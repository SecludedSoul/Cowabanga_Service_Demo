import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { env } from '../lib/env';

/**
 * Print Bridge link (server side). Railway cannot reach the printer in the shop, so a small program in the shop
 * (`bridge/index.mjs`, e.g. on the shop Mac) connects OUT to this server, authenticates with PRINT_BRIDGE_TOKEN and keeps a
 * stream open. Print jobs (ready-made ESC/POS bytes) are pushed down that stream; the bridge sends them to the printer
 * and reports back.
 *
 * Owner decision: a slip that cannot be printed is skipped, the shop keeps working. So jobs live only in memory: a job
 * waits at most JOB_TTL_MS for a bridge (covers a short reconnect or a deploy), then it is dropped. No schema change.
 * A job already handed to a bridge is never sent twice (no double tickets).
 */

const JOB_TTL_MS = 2 * 60_000;
const ACK_TIMEOUT_MS = 20_000;
const HEARTBEAT_MS = 20_000;

interface Job {
  id: string;
  label: string;
  bytes: Buffer;
  sent: boolean;
  timer: NodeJS.Timeout;
  resolve: () => void;
  reject: (e: Error) => void;
}

interface BridgeClient {
  res: Response;
  name: string;
  connectedAt: Date;
}

const clients: BridgeClient[] = [];
const jobs = new Map<string, Job>();

export const bridgeConfigured = () => Boolean(env.printBridgeToken);
export const bridgeConnected = () => clients.length > 0;

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time check of "Authorization: Bearer <token>". */
export function bridgeTokenOk(authorization: string | undefined): boolean {
  if (!env.printBridgeToken || !authorization?.startsWith('Bearer ')) return false;
  return timingSafeEqual(digest(authorization.slice(7).trim()), digest(env.printBridgeToken));
}

function finish(job: Job, err?: Error) {
  clearTimeout(job.timer);
  jobs.delete(job.id);
  if (err) job.reject(err);
  else job.resolve();
}

function push(client: BridgeClient, job: Job) {
  job.sent = true;
  clearTimeout(job.timer);
  job.timer = setTimeout(() => finish(job, new Error(`the print bridge "${client.name}" did not confirm the job`)), ACK_TIMEOUT_MS);
  client.res.write(`event: job\ndata: ${JSON.stringify({ id: job.id, label: job.label, data: job.bytes.toString('base64') })}\n\n`);
}

/** The newest connection gets the jobs (an older one is usually a dead connection that has not noticed yet). */
const current = () => clients[clients.length - 1];

/** GET /api/print-bridge/stream — a bridge connects. Waiting jobs are sent at once. */
export function addBridge(res: Response, name: string) {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const client: BridgeClient = { res, name, connectedAt: new Date() };
  clients.push(client);
  console.log(`[print-bridge] "${name}" connected (${clients.length} open)`);
  res.write(`event: hello\ndata: ${JSON.stringify({ heartbeatMs: HEARTBEAT_MS })}\n\n`);
  for (const job of jobs.values()) if (!job.sent) push(client, job);
  const beat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  res.on('close', () => {
    clearInterval(beat);
    const i = clients.indexOf(client);
    if (i >= 0) clients.splice(i, 1);
    console.log(`[print-bridge] "${name}" disconnected (${clients.length} open)`);
  });
}

/** Queue bytes for the bridge. Resolves when the bridge reports the printer took them; rejects on failure or timeout. */
export function dispatchToBridge(bytes: Buffer, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const job: Job = { id, label, bytes, sent: false, resolve, reject, timer: setTimeout(() => finish(job, new Error('no print bridge was connected, the slip was skipped')), JOB_TTL_MS) };
    jobs.set(id, job);
    const client = current();
    if (client) push(client, job);
  });
}

/** POST /api/print-bridge/jobs/:id/result — the bridge reports. Unknown ids (already timed out) are ignored. */
export function settleJob(id: string, ok: boolean, error: string | null) {
  const job = jobs.get(id);
  if (!job) return false;
  finish(job, ok ? undefined : new Error(error || 'the printer did not take the job'));
  return true;
}

export function bridgeStatus() {
  return { configured: bridgeConfigured(), connected: bridgeConnected(), bridges: clients.map((c) => ({ name: c.name, connectedAt: c.connectedAt })), waitingJobs: jobs.size };
}
