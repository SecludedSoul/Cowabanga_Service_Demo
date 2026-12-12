import type { IngredientType } from '@prisma/client';

export const INGREDIENT_TYPES = ['RAW', 'PREP', 'RESALE', 'SUPPLY'] as const satisfies readonly IngredientType[];

export const TYPE_LABEL: Record<IngredientType, string> = {
  RAW: 'Raw',
  PREP: 'Prep',
  RESALE: 'Resale',
  SUPPLY: 'Supplies',
};

/** Supplies (sponges, bin bags, pizza boxes) have no shelf life: no expiry date, no expiry alerts. */
export const tracksExpiry = (type: IngredientType) => type !== 'SUPPLY';

/**
 * Types a menu recipe (BOM) may use. Supplies are adjusted by hand for now; auto-deducting packaging per
 * order needs per-size rules (a Small box is not 0.6 of a Medium box), so it is a later step.
 */
export const usableInRecipe = (type: IngredientType) => type !== 'SUPPLY';
