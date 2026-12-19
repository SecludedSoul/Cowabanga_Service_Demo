import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http';
import { addBridge, bridgeConfigured, bridgeTokenOk, settleJob } from '../services/printBridge';

/**
 * Endpoints for the Print Bridge program in the shop (bridge/index.mjs). Not for browsers: no cookie session, the bridge
 * sends "Authorization: Bearer <PRINT_BRIDGE_TOKEN>". 404 when no token is configured on this server.
 */
export const printBridgeRouter = Router();

printBridgeRouter.use((req, _res, next) => {
  if (!bridgeConfigured()) return next(new HttpError(404, 'Not found'));
  if (!bridgeTokenOk(req.get('authorization'))) return next(new HttpError(401, 'Bad print bridge token'));
  next();
});

// GET /api/print-bridge/stream — the bridge keeps this open and receives "job" events.
printBridgeRouter.get('/stream', (req, res) => {
  const name = (req.get('x-bridge-name') ?? 'bridge').replace(/[^\w .-]/g, '').slice(0, 40) || 'bridge';
  addBridge(res, name);
});

// POST /api/print-bridge/jobs/:id/result { ok, error? } — what happened at the printer.
printBridgeRouter.post('/jobs/:id/result', (req, res) => {
  const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
  const body = z.object({ ok: z.boolean(), error: z.string().max(300).nullish() }).parse(req.body);
  res.json({ known: settleJob(id, body.ok, body.error ?? null) });
});
