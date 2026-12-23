import net from 'node:net';
import type { PaymentMethod } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { DELIVERY_PLATFORM_LABEL, type DeliveryPlatform } from '../lib/deliveryPlatforms';
import { env } from '../lib/env';
import { EscPos, LINE_WIDTH, leftRight, wrap } from '../lib/escpos';
import { HttpError } from '../lib/http';
import { prisma } from '../lib/prisma';
import { bangkokDayRange } from '../lib/time';
import type { OrderDto } from './orders';
import { bridgeConfigured, bridgeConnected, dispatchToBridge } from './printBridge';

/**
 * Slips printed on the shop's thermal printer (Xprinter XP-C300H, ESC/POS over raw TCP port 9100):
 *  - a KITCHEN TICKET as soon as an order with kitchen items is sent (items only, a reminder to accept it on the screen;
 *    the printer beeps on every cut, so everyone hears that a new order came in);
 *  - a RECEIPT when a bill is paid (Pay Now, or Mark paid for a Pay Later bill), and on demand from the POS (reprint,
 *    today's bills only).
 * Direct: the server opens the TCP connection itself (only when it runs inside the shop network, PRINTER_HOST set).
 * Production (Railway): the same bytes go through the Print Bridge (services/printBridge.ts, bridge/index.mjs). Printing never fails or delays an order: automatic prints are queued and errors are only logged.
 */

/**
 * Two ways to reach the printer: DIRECT (this server is inside the shop LAN, PRINTER_HOST set) or through the PRINT
 * BRIDGE (production on Railway: PRINT_BRIDGE_TOKEN set and a bridge program in the shop connected). Direct wins if both.
 */
const automaticPrinting = () => Boolean(env.printerHost) || bridgeConfigured();
/** Whether a slip can be printed right now (drives the POS Receipts button). */
export const printingEnabled = () => Boolean(env.printerHost) || bridgeConnected();

// ---- transport -------------------------------------------------------------------------------------------------

/** The printer takes one connection at a time: jobs are sent one after the other. */
let queue: Promise<unknown> = Promise.resolve();

function sendOnce(bytes: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const host = env.printerHost!;
    const socket = net.createConnection({ host, port: env.printerPort });
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        socket.destroy();
        reject(err);
      } else {
        // The printer may keep its side open; our bytes are flushed, so close after a moment.
        setTimeout(() => socket.destroy(), 500);
        resolve();
      }
    };
    const timer = setTimeout(() => finish(new Error('timed out')), 5000);
    socket.once('connect', () => socket.end(bytes));
    socket.once('finish', () => finish());
    socket.once('error', (e) => finish(e));
  });
}

function send(bytes: Buffer): Promise<void> {
  const job = queue.then(() => sendOnce(bytes));
  queue = job.catch(() => undefined);
  return job;
}

function printerProblem(e: unknown): string {
  if (!env.printerHost) return `Print bridge: ${(e as Error)?.message ?? 'unknown error'}`;
  const code = (e as NodeJS.ErrnoException)?.code ?? (e as Error)?.message ?? 'unknown';
  return `The printer (${env.printerHost}) did not answer [${code}]: check that it is switched on, has paper and is on the shop network`;
}

/** Send a slip by whichever way is set up (see automaticPrinting). */
function deliver(bytes: Buffer, label: string): Promise<void> {
  return env.printerHost ? send(bytes) : dispatchToBridge(bytes, label);
}

// ---- formatting helpers ----------------------------------------------------------------------------------------

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function bangkokDateTime(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${p('day')}/${p('month')}/${p('year')} ${p('hour')}:${p('minute')}:${p('second')}`;
}

/** "Half & Half (Medium tray): Margherita + Pepperoni" -> name + "Margherita / Pepperoni" on its own line. */
function splitHalves(name: string): { name: string; flavours: string | null } {
  const i = name.indexOf('): ');
  if (i < 0) return { name, flavours: null };
  return { name: name.slice(0, i + 1), flavours: name.slice(i + 3).replace(' + ', ' / ') };
}

interface SlipItem {
  id: string;
  parentItemId: string | null;
  name: string;
  quantity: number;
  lineTotal: number;
  note: string | null;
  needsKitchen: boolean;
}

/** Main lines with their add-ons, in the order given. */
function groupLines(items: SlipItem[]) {
  const mains = items.filter((i) => !i.parentItemId);
  return mains.map((m) => ({ main: m, addOns: items.filter((a) => a.parentItemId === m.id) }));
}

/** Word-wrap `text` and put `indent` in front of every line (wrap() itself drops leading spaces). */
const indented = (indent: string, text: string) => wrap(text, LINE_WIDTH - indent.length).map((t) => indent + t);

/** "Mint N. (Cashier)" -> "Mint N.": the role in brackets is not needed on paper. */
const personName = (displayName: string) => displayName.replace(/\s*\(.*\)\s*$/, '').trim() || displayName;

function platformLabel(platform: string | null): string {
  return platform ? (DELIVERY_PLATFORM_LABEL[platform as DeliveryPlatform] ?? platform) : 'Delivery';
}

const METHOD_LABEL: Record<PaymentMethod, string> = { CASH: 'Cash', PROMPTPAY: 'PromptPay', CARD: 'Card', DELIVERY: 'Delivery', SPLIT: 'Split pay' };

// ---- kitchen ticket --------------------------------------------------------------------------------------------

export function buildKitchenTicket(order: OrderDto): Buffer | null {
  const lines = groupLines(order.items).filter((g) => g.main.needsKitchen);
  if (!lines.length) return null;
  const p = new EscPos();
  p.align('center').bold(true).size(2, 2).line(`#${order.orderNumber}`).size(1, 1).bold(false);
  p.line(`KITCHEN TICKET  ${bangkokDateTime(new Date(order.createdAt))}`);
  if (order.billOrderNumber) p.bold(true).line(`EXTRA for bill #${order.billOrderNumber}`).bold(false);
  if (order.paymentMethod === 'DELIVERY') {
    p.bold(true).line(`Delivery - ${platformLabel(order.deliveryPlatform)}${order.externalOrderRef ? `  ${order.externalOrderRef}` : ''}`).bold(false);
  }
  p.align('left').rule();
  for (const g of lines) {
    const { name, flavours } = splitHalves(g.main.name);
    p.size(1, 2).bold(true).lines(wrap(`${g.main.quantity} x ${name}`, LINE_WIDTH)).bold(false);
    if (flavours) p.lines(indented('    ', flavours));
    for (const a of g.addOns) p.lines(indented('    ', `+ ${a.name}`));
    p.size(1, 1);
    if (g.main.note) p.bold(true).lines(indented('    ', `NOTE: ${g.main.note}`)).bold(false);
    p.line();
  }
  p.rule();
  p.align('center').bold(true).size(1, 2).line("Don't forget to ACCEPT").line('this order in the system').size(1, 1).bold(false);
  p.align('left').cut(3);
  return p.bytes();
}

/** Automatic: right after an order with kitchen items is sent. Never throws. */
export function printKitchenTicket(order: OrderDto): void {
  if (!automaticPrinting()) return;
  const bytes = buildKitchenTicket(order);
  if (!bytes) return;
  deliver(bytes, `kitchen ticket #${order.orderNumber}`).catch((e) => console.error(`[print] kitchen ticket #${order.orderNumber} failed: ${printerProblem(e)}`));
}

// ---- receipt ---------------------------------------------------------------------------------------------------

const billInclude = {
  items: { orderBy: { menuNameSnapshot: 'asc' } },
  cashier: { select: { displayName: true } },
} satisfies Prisma.OrderInclude;

/** The paid orders of the bill that `orderId` belongs to (first order first). Voided and rejected orders are left out. */
async function loadPaidBill(orderId: string) {
  const picked = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, billOrderId: true } });
  if (!picked) throw new HttpError(404, 'Order not found');
  const headId = picked.billOrderId ?? picked.id;
  const members = await prisma.order.findMany({
    where: {
      OR: [{ id: headId }, { billOrderId: headId }],
      paymentStatus: 'PAID',
      orderStatus: { notIn: ['CANCELLED', 'REJECTED', 'REJECT_PENDING'] },
    },
    include: billInclude,
    orderBy: { createdAt: 'asc' },
  });
  const head = await prisma.order.findUnique({ where: { id: headId }, select: { createdAt: true, orderNumber: true } });
  return { headId, head, members };
}

/** What goes on a receipt: a whole bill (buildReceipt) or one part of a bill paid with Split pay (buildSplitReceipt). */
interface ReceiptInput {
  /** Orders listed in the header, and their lines (amounts = what this receipt charges for them). */
  orderNumbers: string[];
  linesPerOrder: SlipItem[][];
  paidAt: Date;
  cashierName: string;
  total: Prisma.Decimal;
  methodLabel: string;
  delivery: { platform: string | null; ref: string | null } | null;
  /** Split pay: "Split pay part 2 of bill #CB-1001" under the order line. */
  partLine: string | null;
}

function renderReceipt(r: ReceiptInput, reprintAt: Date | null): Buffer {
  const isDelivery = r.delivery !== null;
  const vat = r.total.mul(7).div(107).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const beforeVat = r.total.sub(vat);

  const p = new EscPos();
  p.align('center');
  if (env.receiptTestBanner) p.bold(true).line('*** TEST PRINT - NOT A TAX INVOICE ***').bold(false).line();
  p.bold(true).size(1, 2).line(env.receiptShopName).size(1, 1).bold(false);
  for (const a of env.receiptAddress) p.line(a);
  if (env.receiptTaxId) p.line(`Tax ID ${env.receiptTaxId} (${env.receiptBranch})`);
  p.line().bold(true).line('RECEIPT / ABBREVIATED TAX INVOICE').bold(false).line('(VAT INCLUDED)');
  if (reprintAt) p.bold(true).line(`** REPRINT ${bangkokDateTime(reprintAt)} **`).bold(false);
  p.align('left').rule();

  p.line(leftRight('Doc no : (pending)', 'POS ID: (pending)'));
  p.line(`Date   : ${bangkokDateTime(r.paidAt)}`);
  const cashier = `Cashier: ${personName(r.cashierName)}`.slice(0, 26);
  if (r.orderNumbers.length === 1) p.line(leftRight(`Order  : ${r.orderNumbers[0]}`, cashier));
  else {
    p.lines(wrap(`Orders : ${r.orderNumbers.join(', ')}`, LINE_WIDTH));
    p.line(cashier);
  }
  if (r.partLine) p.bold(true).line(r.partLine).bold(false);
  if (r.delivery) {
    p.bold(true).line(`Delivery: ${platformLabel(r.delivery.platform)}`).bold(false);
    if (r.delivery.ref) p.line(`App order no: ${r.delivery.ref}`);
  }
  p.rule();

  // Items. Delivery: the app price covers the whole order, so lines carry no amounts (one total below).
  const AMOUNT = 10;
  const NAME = LINE_WIDTH - AMOUNT;
  const itemRows: string[] = [];
  // prefix = the qty column ("2   ") or an indent; the name wraps after it, the amount stays on the first line.
  const row = (prefix: string, name: string, amount: number | null) => {
    const width = (amount === null ? LINE_WIDTH : NAME - 1) - prefix.length;
    const parts = wrap(name, width);
    const first = prefix + parts[0];
    itemRows.push(amount === null ? first : first.padEnd(NAME) + money(amount).padStart(AMOUNT));
    const rest = parts.slice(1).join(' ');
    if (rest) itemRows.push(...indented(' '.repeat(prefix.length), rest));
  };
  let count = 0;
  let qty = 0;
  for (const lines of r.linesPerOrder) {
    for (const g of groupLines(lines)) {
      count += 1;
      qty += g.main.quantity;
      const { name, flavours } = splitHalves(g.main.name);
      row(String(g.main.quantity).padEnd(4), name, isDelivery ? null : g.main.lineTotal);
      if (flavours) itemRows.push(...indented('    ', flavours));
      if (!isDelivery && g.main.quantity > 1) itemRows.push(`    ${g.main.quantity} x ${money(g.main.lineTotal / g.main.quantity)}`);
      for (const a of g.addOns) row('    + ', a.name, isDelivery ? null : a.lineTotal);
      if (g.main.note) itemRows.push(...indented('    ', `Note: ${g.main.note}`));
    }
  }
  p.line(isDelivery ? 'Qty Item' : leftRight('Qty Item', 'Amount')).lines(itemRows).rule();
  p.line(`Items: ${count}   Qty: ${qty}`);
  // VAT breakdown first, then the total (owner's wish 2026-12-22, same order as the receipt approved on paper on 2026-12-20).
  p.line(leftRight('Subtotal (before VAT)', money(beforeVat.toNumber())));
  p.line(leftRight('VAT 7%', money(vat.toNumber())));
  p.rule();
  p.bold(true).size(1, 2).line(leftRight(isDelivery ? 'TOTAL (app price)' : 'TOTAL', money(r.total.toNumber()))).size(1, 1).bold(false);
  p.line('  (VAT included)');
  p.rule();
  p.line(leftRight(`Paid by ${r.methodLabel}`, money(r.total.toNumber())));
  p.rule();
  p.align('center').line('Thank you!');
  if (env.receiptTestBanner) p.line().bold(true).line('*** TEST PRINT - NOT A TAX INVOICE ***').bold(false);
  p.align('left').cut(4);
  return p.bytes();
}

const slipItem = (i: { id: string; parentItemId: string | null; menuNameSnapshot: string; note: string | null; needsKitchen: boolean }, quantity: number, lineTotal: number): SlipItem => ({
  id: i.id,
  parentItemId: i.parentItemId,
  name: i.menuNameSnapshot,
  quantity,
  lineTotal,
  note: i.note,
  needsKitchen: i.needsKitchen,
});

export function buildReceipt(bill: Awaited<ReturnType<typeof loadPaidBill>>, reprintAt: Date | null): Buffer {
  const { members } = bill;
  const first = members[0];
  const isDelivery = members.length === 1 && first.paymentMethod === 'DELIVERY';
  return renderReceipt(
    {
      orderNumbers: members.map((o) => o.orderNumber),
      linesPerOrder: members.map((o) => o.items.map((i) => slipItem(i, i.quantity, i.lineTotal.toNumber()))),
      paidAt: members.reduce((latest, o) => (o.paidAt && o.paidAt > latest ? o.paidAt : latest), first.paidAt ?? first.createdAt),
      cashierName: first.cashier.displayName,
      total: members.reduce((s, o) => s.add(o.totalAmount), new Prisma.Decimal(0)),
      methodLabel: first.paymentMethod === 'DELIVERY' ? `Delivery (${platformLabel(first.deliveryPlatform)})` : METHOD_LABEL[first.paymentMethod],
      delivery: isDelivery ? { platform: first.deliveryPlatform, ref: first.externalOrderRef } : null,
      partLine: null,
    },
    reprintAt,
  );
}

// ---- split pay receipt: one per part, only the lines (and quantities) that part paid --------------------------------

async function loadSplitPayment(paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      cashier: { select: { displayName: true } },
      billOrder: { select: { orderNumber: true } },
      items: { include: { orderItem: { include: { order: { select: { orderNumber: true, createdAt: true } } } } } },
    },
  });
  if (!payment) throw new HttpError(404, 'Payment not found');
  const part = await prisma.payment.count({ where: { billOrderId: payment.billOrderId, paidAt: { lte: payment.paidAt } } });
  return { payment, part };
}

export function buildSplitReceipt({ payment, part }: Awaited<ReturnType<typeof loadSplitPayment>>, reprintAt: Date | null): Buffer {
  // Group the paid lines by order (oldest order first), keeping each order's line order (by name, as on the bill receipt).
  const byOrder = new Map<string, { createdAt: Date; lines: SlipItem[] }>();
  const sorted = [...payment.items].sort((a, b) => a.orderItem.menuNameSnapshot.localeCompare(b.orderItem.menuNameSnapshot));
  for (const pi of sorted) {
    const o = pi.orderItem.order;
    const entry = byOrder.get(o.orderNumber) ?? { createdAt: o.createdAt, lines: [] };
    entry.lines.push(slipItem(pi.orderItem, pi.quantity, pi.amount.toNumber()));
    byOrder.set(o.orderNumber, entry);
  }
  const orders = [...byOrder.entries()].sort(([, a], [, b]) => a.createdAt.getTime() - b.createdAt.getTime());
  return renderReceipt(
    {
      orderNumbers: orders.map(([n]) => n),
      linesPerOrder: orders.map(([, e]) => e.lines),
      paidAt: payment.paidAt,
      cashierName: payment.cashier.displayName,
      total: payment.amount,
      methodLabel: METHOD_LABEL[payment.method],
      delivery: null,
      partLine: `Split pay: part ${part} of bill #${payment.billOrder.orderNumber}`,
    },
    reprintAt,
  );
}

/** Automatic: right after a part of a bill is paid with Split pay. Never throws. */
export function printSplitReceipt(paymentId: string): void {
  if (!automaticPrinting()) return;
  loadSplitPayment(paymentId)
    .then((p) => deliver(buildSplitReceipt(p, null), `receipt #${p.payment.billOrder.orderNumber} part ${p.part}`))
    .catch((e) => console.error(`[print] split receipt ${paymentId} failed: ${e instanceof HttpError ? e.message : printerProblem(e)}`));
}

/** POST /orders/payments/:paymentId/receipt — reprint one part of a bill paid today. Waits for the printer and reports. */
export async function reprintSplitReceipt(paymentId: string): Promise<{ orderNumber: string; part: number }> {
  assertCanPrint();
  const loaded = await loadSplitPayment(paymentId);
  const { start, end } = bangkokDayRange();
  if (loaded.payment.paidAt < start || loaded.payment.paidAt >= end) throw new HttpError(409, "Only today's receipts can be printed again");
  try {
    await deliver(buildSplitReceipt(loaded, new Date()), `reprint #${loaded.payment.billOrder.orderNumber} part ${loaded.part}`);
  } catch (e) {
    throw new HttpError(503, printerProblem(e));
  }
  return { orderNumber: loaded.payment.billOrder.orderNumber, part: loaded.part };
}

function assertCanPrint() {
  if (!env.printerHost && !bridgeConfigured()) throw new HttpError(503, 'Printing is not set up on this server');
  if (!printingEnabled()) throw new HttpError(503, 'The print bridge in the shop is not connected: check that the shop computer is on and running the bridge');
}

/** Automatic: right after a bill is paid. Never throws. */
export function printReceiptAfterPayment(orderId: string): void {
  if (!automaticPrinting()) return;
  loadPaidBill(orderId)
    .then((bill) => (bill.members.length ? deliver(buildReceipt(bill, null), `receipt #${bill.members.map((o) => o.orderNumber).join('+')}`) : undefined))
    .catch((e) => console.error(`[print] receipt for order ${orderId} failed: ${e instanceof HttpError ? e.message : printerProblem(e)}`));
}

/** POST /orders/:id/receipt — the cashier reprints the receipt of a bill paid today. Waits for the printer and reports. */
export async function reprintReceipt(orderId: string): Promise<{ orderNumbers: string[] }> {
  assertCanPrint();
  const bill = await loadPaidBill(orderId);
  const { start, end } = bangkokDayRange();
  if (!bill.head || bill.head.createdAt < start || bill.head.createdAt >= end) throw new HttpError(409, "Only today's receipts can be printed again");
  if (!bill.members.length) throw new HttpError(409, 'This bill is not paid yet: its receipt prints when it is paid');
  if (bill.members.some((o) => o.paymentMethod === 'SPLIT')) throw new HttpError(409, 'This bill was paid in parts (Split pay): print each part from its own line');
  try {
    await deliver(buildReceipt(bill, new Date()), `reprint #${bill.members.map((o) => o.orderNumber).join('+')}`);
  } catch (e) {
    throw new HttpError(503, printerProblem(e));
  }
  return { orderNumbers: bill.members.map((o) => o.orderNumber) };
}
