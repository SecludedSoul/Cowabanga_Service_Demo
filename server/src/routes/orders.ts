import { DELIVERY_PLATFORMS } from '../lib/deliveryPlatforms';
import { Router } from 'express';
import { z } from 'zod';
import { bangkokDayRange } from '../lib/time';
import { requireRole, verifyToken } from '../middleware/auth';
import {
  addToBill,
  advanceKitchenStatus,
  completeOrder,
  createOrder,
  confirmReject,
  listOrders,
  markPaid,
  rejectOrder,
  returnRejectedToKitchen,
  splitPay,
  voidOrder,
} from '../services/orders';
import { KITCHEN_REASON_CODES, RESOLUTION_CODES } from '../lib/rejectReasons';
import { addSseClient } from '../services/sse';
import { printingEnabled, reprintReceipt, reprintSplitReceipt } from '../services/printing';

export const ordersRouter = Router();

// Every order route needs a session. Roles are enforced per route below.
ordersRouter.use(verifyToken);

const COUNTER = ['CASHIER', 'MANAGER', 'OWNER'] as const;
const KITCHEN = ['STAFF', 'MANAGER', 'OWNER'] as const;
const ANY_ORDER_VIEWER = ['CASHIER', 'STAFF', 'MANAGER', 'OWNER'] as const;

const idParam = z.object({ id: z.string().uuid() });
const paymentMethod = z.enum(['CASH', 'PROMPTPAY', 'CARD', 'DELIVERY']);
// Sub-data of DELIVERY. Whether it is required is checked in the service (platformForPayment), which gives the clear 400 message.
const deliveryPlatform = z.enum(DELIVERY_PLATFORMS).nullish();
// The price typed from the delivery app and its order code. Required / format checks live in the service (clear 400 messages).
const deliveryTotal = z.number().finite().max(1_000_000).nullish();
const externalOrderRef = z.string().max(60).nullish();
const lineNote = z.string().max(400).nullish();

// GET /api/orders/stream — live updates for POS, kitchen and dashboard (SSE, cookie-auth).
ordersRouter.get('/stream', requireRole([...ANY_ORDER_VIEWER]), (req, res) => {
  addSseClient(res);
});

// GET /api/orders?scope=active|today
ordersRouter.get('/', requireRole([...ANY_ORDER_VIEWER]), async (req, res) => {
  const scope = z.enum(['active', 'today']).default('active').parse(req.query.scope ?? undefined);
  const { start, end } = bangkokDayRange();
  res.json({ orders: await listOrders(scope, start, end) });
});

// POST /api/orders — confirm & send to kitchen (FIFO stock deduction happens here).
const createSchema = z.object({
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(99),
        size: z.enum(['SMALL', 'MEDIUM', 'SLICE']).optional(),
        // Half & Half: the two flavours. Prices and portions are always resolved server-side.
        halves: z.tuple([z.string().uuid(), z.string().uuid()]).optional(),
        // Add-ons ticked for this pizza (ADD_ON menu items). Prices and stock come from the database.
        addOns: z.array(z.string().uuid()).max(10).optional(),
        // Remark for the kitchen ("less cheese"). Any item, any payment method.
        note: lineNote,
      }),
    )
    .min(1)
    .max(50),
  paymentMethod,
  deliveryPlatform,
  deliveryTotal,
  externalOrderRef,
  payNow: z.boolean(),
});

ordersRouter.post('/', requireRole([...COUNTER]), async (req, res) => {
  const body = createSchema.parse(req.body);
  const result = await createOrder(body, req.user!.id);
  res.status(201).json(result);
});

// POST /api/orders/:id/add  { items } — the customer of an unpaid Pay Later bill orders more. The new items become their own
// order (own kitchen ticket with only the new items, own stock deduction) on the same bill, paid together with it.
ordersRouter.post('/:id/add', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { items } = z.object({ items: createSchema.shape.items }).parse(req.body);
  res.status(201).json(await addToBill(id, items, req.user!.id));
});

// POST /api/orders/:id/accept  NEW -> PREPARING
ordersRouter.post('/:id/accept', requireRole([...KITCHEN]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ order: await advanceKitchenStatus(id, 'PREPARING', req.user!.id) });
});

// POST /api/orders/:id/ready  PREPARING -> READY
ordersRouter.post('/:id/ready', requireRole([...KITCHEN]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ order: await advanceKitchenStatus(id, 'READY', req.user!.id) });
});

// POST /api/orders/:id/pay  { paymentMethod } — settle a Pay Later bill: every unpaid order of the bill is paid at once.
// Answer: { order (the one asked for), orders (every order that was paid) }.
ordersRouter.post('/:id/pay', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { paymentMethod: method, deliveryPlatform: platform, deliveryTotal: total, externalOrderRef: ref } = z
    .object({ paymentMethod, deliveryPlatform, deliveryTotal, externalOrderRef })
    .parse(req.body);
  res.json(await markPaid(id, method, platform, { deliveryTotal: total, externalOrderRef: ref }));
});

// POST /api/orders/:id/split-pay  { paymentMethod, items: [{ orderItemId, quantity }] } — one person pays for their own items
// of a bill (the id may be any order of the bill). Add-ons follow their pizza. When nothing is left to pay, the bill becomes
// PAID (method SPLIT). Answer: { payment (this part), orders (every order of the bill), billPaid }.
ordersRouter.post('/:id/split-pay', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = z
    .object({
      paymentMethod: z.enum(['CASH', 'PROMPTPAY', 'CARD']),
      items: z.array(z.object({ orderItemId: z.string().uuid(), quantity: z.number().int().min(1).max(99) })).min(1).max(100),
    })
    .parse(req.body);
  res.json(await splitPay(id, body.paymentMethod, body.items, req.user!.id));
});

// POST /api/orders/payments/:paymentId/receipt — print one Split pay part again (paid today only). Waits for the printer.
ordersRouter.post('/payments/:paymentId/receipt', requireRole([...COUNTER]), async (req, res) => {
  const { paymentId } = z.object({ paymentId: z.string().uuid() }).parse(req.params);
  res.json(await reprintSplitReceipt(paymentId));
});

// GET /api/orders/printer — whether this server can print (the POS shows the Receipts button only then).
ordersRouter.get('/printer', requireRole([...COUNTER]), (_req, res) => {
  res.json({ enabled: printingEnabled() });
});

// POST /api/orders/:id/receipt — print the receipt of a paid bill again (today's bills only). Waits for the printer.
ordersRouter.post('/:id/receipt', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await reprintReceipt(id));
});

// POST /api/orders/:id/complete  READY -> COMPLETED (paid or unpaid)
ordersRouter.post('/:id/complete', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ order: await completeOrder(id) });
});

// POST /api/orders/:id/void  { reason } — soft cancel, MANAGER/OWNER only, audited. No DELETE route exists by design.
ordersRouter.post('/:id/void', requireRole(['MANAGER', 'OWNER']), async (req, res) => {
  const { id } = idParam.parse(req.params);
  // returnStock is required (no default): the caller must say whether the ingredients go back to stock.
  const { reason, returnStock } = z.object({ reason: z.string().trim().min(3).max(300), returnStock: z.boolean() }).parse(req.body);
  res.json({ order: await voidOrder(id, req.user!.id, reason, returnStock) });
});

// ---- Reject flow: the kitchen rejects, the counter confirms or sends it back. Not a void; every step is audited. ----

// POST /api/orders/:id/reject  { reasons[], note? } — kitchen staff who are clocked in (managers/owners too)
ordersRouter.post('/:id/reject', requireRole([...KITCHEN]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = z.object({ reasons: z.array(z.enum(KITCHEN_REASON_CODES)).min(1).max(5), note: z.string().trim().max(300).nullish() }).parse(req.body);
  res.json({ order: await rejectOrder(id, req.user!, body.reasons, body.note ?? null) });
});

// POST /api/orders/:id/reject/confirm  { resolution, note? } — counter: final, returns stock
ordersRouter.post('/:id/reject/confirm', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = z.object({ resolution: z.enum(RESOLUTION_CODES), note: z.string().trim().max(300).nullish() }).parse(req.body);
  res.json({ order: await confirmReject(id, req.user!, body.resolution, body.note ?? null) });
});

// POST /api/orders/:id/reject/return  { note? } — counter: the kitchen makes it after all
ordersRouter.post('/:id/reject/return', requireRole([...COUNTER]), async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = z.object({ note: z.string().trim().max(300).nullish() }).parse(req.body);
  res.json({ order: await returnRejectedToKitchen(id, req.user!, body.note ?? null) });
});
