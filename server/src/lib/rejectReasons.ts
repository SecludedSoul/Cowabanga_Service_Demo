/**
 * Reject-order checklists. Fixed in code (not editable in Admin): the codes are stored on the order and in the
 * audit log, the labels are what people read. The client keeps its own copy of the labels (client/src/lib/rejectReasons.ts).
 */
export const KITCHEN_REJECT_REASONS = {
  OUT_OF_INGREDIENT: 'Ingredient ran out',
  EQUIPMENT_PROBLEM: 'Oven or equipment problem',
  TOO_BUSY: 'Too busy to take it now',
  CANNOT_MAKE_NOW: 'Cannot make this item right now',
  OTHER: 'Other (note required)',
} as const;

/** What the counter did about the customer once it confirmed the rejection. */
export const COUNTER_REJECT_RESOLUTIONS = {
  CUSTOMER_CANCELLED: 'Customer cancelled the order',
  CUSTOMER_CHANGED_ORDER: 'Customer changed to another order',
  REFUNDED: 'Money refunded to the customer',
  NO_PAYMENT_TAKEN: 'Nothing was paid, no refund needed',
  OTHER: 'Other (note required)',
} as const;

export type KitchenRejectReason = keyof typeof KITCHEN_REJECT_REASONS;
export type CounterRejectResolution = keyof typeof COUNTER_REJECT_RESOLUTIONS;

export const KITCHEN_REASON_CODES = Object.keys(KITCHEN_REJECT_REASONS) as [KitchenRejectReason, ...KitchenRejectReason[]];
export const RESOLUTION_CODES = Object.keys(COUNTER_REJECT_RESOLUTIONS) as [CounterRejectResolution, ...CounterRejectResolution[]];
