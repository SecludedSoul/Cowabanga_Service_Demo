import { PrismaClient } from '@prisma/client';
import './env';

/**
 * Time limits for every interactive transaction (orders, payments, Split pay, void, reject, stock...).
 * Prisma's defaults are 2 s to get a connection and 5 s per transaction. In the dinner rush of 2026-12-26 that failed
 * 9 times ("Transaction already closed / not found", shown as "Internal server error"): several orders at once wait for
 * the same row locks (stock batches, the bill), and production reaches its database through Railway's public proxy
 * (the database is in another Railway project), so every query takes longer. With more room they wait their turn
 * instead of failing. A transaction that still runs out of time is rolled back as a whole: nothing is half-saved.
 */
export const TRANSACTION_MAX_WAIT_MS = 10_000;
export const TRANSACTION_TIMEOUT_MS = 30_000;

export const prisma = new PrismaClient({
  transactionOptions: { maxWait: TRANSACTION_MAX_WAIT_MS, timeout: TRANSACTION_TIMEOUT_MS },
});
