/**
 * Delivery platforms (sub-data of payment method Delivery). Keep the codes in sync with server/src/lib/deliveryPlatforms.ts:
 * to add a platform, add one line to both files (no migration needed). Never rename a code, only its label.
 */
export const DELIVERY_PLATFORMS = [
  { code: 'GRAB', label: 'Grab' },
  { code: 'LINEMAN', label: 'LINE MAN' },
  { code: 'SHOPEEFOOD', label: 'ShopeeFood' },
] as const;
export type DeliveryPlatform = (typeof DELIVERY_PLATFORMS)[number]['code'];

/** "Grab", or "Not recorded" for an older Delivery order made before platforms were stored. */
export const platformLabel = (code: string | null | undefined) => DELIVERY_PLATFORMS.find((p) => p.code === code)?.label ?? 'Not recorded';

/** Payment method as shown on a ticket: "Delivery · Grab" (just "Delivery" for an older order with no platform). */
export const methodLabel = (method: string, platform: string | null | undefined) =>
  method === 'DELIVERY' && platform ? `Delivery · ${platformLabel(platform)}` : method === 'SPLIT' ? 'Split pay' : method;

/**
 * Method shown on an order card. An unpaid order made as Pay Later has no real method yet (the POS stores CASH as a
 * placeholder; it is chosen at "Mark paid"), so it reads "Pay later". Unpaid Delivery orders keep their Delivery label.
 */
export const orderMethodLabel = (o: { paymentStatus: string; paymentMethod: string; deliveryPlatform: string | null; paidAmount?: number }) =>
  o.paymentStatus === 'UNPAID' && o.paymentMethod !== 'DELIVERY' ? ((o.paidAmount ?? 0) > 0 ? 'Part paid' : 'Pay later') : methodLabel(o.paymentMethod, o.deliveryPlatform);

/** The price typed from the delivery app: a number above 0 with at most 2 decimals, else null (used by the POS before sending). */
export function parseAppPrice(text: string): number | null {
  const t = text.replace(/[,\s฿]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= 1_000_000 ? n : null;
}

/** Same rule as the server: letters, digits and - _ # only (up to 40). Empty is fine (the code is optional). */
export const validOrderRef = (text: string) => text.trim() === '' || /^[A-Za-z0-9_#-]{1,40}$/.test(text.trim());
