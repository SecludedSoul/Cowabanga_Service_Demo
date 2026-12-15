import { HttpError } from './http';

/**
 * Delivery platforms an order can come from (sub-data of payment method DELIVERY, stored in orders.delivery_platform).
 * To add a platform: add a line here AND in client/src/lib/deliveryPlatforms.ts (same codes). No migration needed.
 * Codes are stored forever, so never rename one; change only the label on the client.
 */
export const DELIVERY_PLATFORMS = ['GRAB', 'LINEMAN', 'SHOPEEFOOD'] as const;
export type DeliveryPlatform = (typeof DELIVERY_PLATFORMS)[number];

export const DELIVERY_PLATFORM_LABEL: Record<DeliveryPlatform, string> = {
  GRAB: 'Grab',
  LINEMAN: 'LINE MAN',
  SHOPEEFOOD: 'ShopeeFood',
};

/**
 * The platform to store for a payment: required for DELIVERY, dropped (null) for every other method.
 * Throws 400 when a Delivery payment names no (or an unknown) platform.
 */
export function platformForPayment(method: string, platform: string | null | undefined): DeliveryPlatform | null {
  if (method !== 'DELIVERY') return null;
  if (!platform || !(DELIVERY_PLATFORMS as readonly string[]).includes(platform)) {
    throw new HttpError(400, 'Choose the delivery platform (Grab, LINE MAN or ShopeeFood)');
  }
  return platform as DeliveryPlatform;
}

/** The order code shown in the delivery app (letters, digits, - _ #; e.g. GF-4821). Empty means "not entered". */
export function normalizeOrderRef(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  if (!/^[A-Za-z0-9_#-]{1,40}$/.test(v)) {
    throw new HttpError(400, 'The app order code can only use letters, numbers and - _ # (up to 40 characters)');
  }
  return v;
}

/** The price shown in the delivery app, which a Delivery order must carry (the cashier types it). */
export function requireAppTotal(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || !(raw > 0) || raw > 1_000_000 || Math.abs(raw * 100 - Math.round(raw * 100)) > 1e-6) {
    throw new HttpError(400, 'Enter the order price shown in the delivery app (more than 0, at most 2 decimals)');
  }
  return raw;
}

/** A cashier's remark on one order line: single spaces, max 200 characters. Empty means none. */
export function normalizeLineNote(raw: string | null | undefined): string | null {
  const v = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!v) return null;
  if (v.length > 200) throw new HttpError(400, 'A note can be up to 200 characters');
  return v;
}
