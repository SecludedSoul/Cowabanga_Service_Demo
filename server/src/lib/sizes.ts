import type { PizzaSize } from '@prisma/client';

/** Display order of sizes (matches the enum declaration order). */
export const PIZZA_SIZES = ['SMALL', 'MEDIUM', 'SLICE'] as const satisfies readonly PizzaSize[];

export const SIZE_LABEL: Record<PizzaSize, string> = {
  SMALL: 'Small tray',
  MEDIUM: 'Medium tray',
  SLICE: 'Slice',
};

/** A Half & Half is two flavours on one tray, so a single slice cannot be split. */
export const HALF_HALF_SIZES: readonly PizzaSize[] = ['SMALL', 'MEDIUM'];
