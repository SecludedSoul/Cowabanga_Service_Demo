/** Labels for the reject-order checklists. Codes must match server/src/lib/rejectReasons.ts. */
export const KITCHEN_REASONS = [
  { code: 'OUT_OF_INGREDIENT', label: 'Ingredient ran out' },
  { code: 'EQUIPMENT_PROBLEM', label: 'Oven or equipment problem' },
  { code: 'TOO_BUSY', label: 'Too busy to take it now' },
  { code: 'CANNOT_MAKE_NOW', label: 'Cannot make this item right now' },
  { code: 'OTHER', label: 'Other (write a note)' },
] as const;

/** What the counter did about the customer. `paid` limits the choices to the ones that make sense. */
export const RESOLUTIONS = [
  { code: 'CUSTOMER_CANCELLED', label: 'Customer cancelled the order', paid: 'any' },
  { code: 'CUSTOMER_CHANGED_ORDER', label: 'Customer changed to another order', paid: 'any' },
  { code: 'REFUNDED', label: 'Money refunded to the customer', paid: 'paid' },
  { code: 'NO_PAYMENT_TAKEN', label: 'Nothing was paid, no refund needed', paid: 'unpaid' },
  { code: 'OTHER', label: 'Other (write a note)', paid: 'any' },
] as const;

export const reasonLabel = (code: string) => KITCHEN_REASONS.find((r) => r.code === code)?.label ?? code;
export const resolutionLabel = (code: string) => RESOLUTIONS.find((r) => r.code === code)?.label ?? code;
