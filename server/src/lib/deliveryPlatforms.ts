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
