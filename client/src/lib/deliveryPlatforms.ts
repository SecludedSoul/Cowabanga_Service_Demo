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
  method === 'DELIVERY' && platform ? `Delivery · ${platformLabel(platform)}` : method;
