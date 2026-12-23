export type UserRole = 'OWNER' | 'MANAGER' | 'ADMIN' | 'CASHIER' | 'STAFF';
export type MenuCategory = 'SIGNATURE_PIZZA' | 'DRINK' | 'ADD_ON';
export type OrderStatus = 'NEW' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED' | 'REJECT_PENDING' | 'REJECTED';
export type PaymentStatus = 'UNPAID' | 'PAID' | 'VOID';
/** SPLIT = the bill was paid in parts (Split pay): the real methods are in Order.payments. */
export type PaymentMethod = 'CASH' | 'PROMPTPAY' | 'CARD' | 'DELIVERY' | 'SPLIT';
/** Methods a single payment can use (SPLIT is only the label of a bill paid in parts). */
export type SingleMethod = Exclude<PaymentMethod, 'SPLIT'>;
/** RAW bought ingredient · PREP made in-house · RESALE bought and sold as-is · SUPPLY consumables (no expiry). */
export type IngredientType = 'RAW' | 'PREP' | 'RESALE' | 'SUPPLY';
export const INGREDIENT_TYPES: IngredientType[] = ['RAW', 'PREP', 'RESALE', 'SUPPLY'];
export const TYPE_LABEL: Record<IngredientType, string> = { RAW: 'Raw', PREP: 'Prep', RESALE: 'Resale', SUPPLY: 'Supplies' };
export const TYPE_HINT: Record<IngredientType, string> = {
  RAW: 'Bought ingredients: flour, cheese, basil, canned tomato',
  PREP: 'Made in-house from raw: dough, sauces, dips',
  RESALE: 'Bought and sold as-is: water, soda',
  SUPPLY: 'Consumables, no expiry: sponges, bin bags, pizza boxes',
};
/** Supplies are adjusted by hand: no expiry date, never in a menu recipe. */
export const tracksExpiry = (t: IngredientType) => t !== 'SUPPLY';

export type PizzaSize = 'SMALL' | 'MEDIUM' | 'SLICE';

export const PIZZA_SIZES: PizzaSize[] = ['SMALL', 'MEDIUM', 'SLICE'];
export const SIZE_LABEL: Record<PizzaSize, string> = { SMALL: 'Small tray', MEDIUM: 'Medium tray', SLICE: 'Slice' };
/** A Half & Half is two flavours on one tray, so no Slice. */
export const HALF_HALF_SIZES: PizzaSize[] = ['SMALL', 'MEDIUM'];

/** Admin > Staff row. `editable` is false for owner/admin accounts (and for managers when the viewer is not the owner). */
export interface StaffMember {
  id: string;
  username: string | null;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  hasPassword: boolean;
  hasPin: boolean;
  lineLinked: boolean;
  lineLinkedAt: string | null;
  invitePendingUntil: string | null;
  editable: boolean;
  isSelf: boolean;
}

export interface SessionUser {
  id: string;
  username: string | null;
  displayName: string;
  role: UserRole;
}

export interface MenuItem {
  id: string;
  name: string;
  category: MenuCategory;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isHalfHalf: boolean;
  /** false = made at the counter (water, cans): the kitchen never sees it. */
  needsKitchen: boolean;
  /** Empty = sold at `price`. Otherwise the cashier picks a size and the price comes from here. */
  sizes: Array<{ size: PizzaSize; price: number }>;
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  /** Set on add-on rows: the id of the pizza line they were ticked for. */
  parentItemId: string | null;
  /** false = not made in the kitchen, so the kitchen screen leaves it out. */
  needsKitchen: boolean;
  name: string;
  /** The cashier's remark for this line ("less cheese"), shown on the kitchen ticket. */
  note: string | null;
  size: PizzaSize | null;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  /** Split pay: how many of this line are already paid (0..quantity). */
  paidQuantity: number;
}

/** One part of a bill paid with Split pay (listed on the bill's first order). */
export interface SplitPayment {
  id: string;
  part: number;
  method: SingleMethod;
  amount: number;
  paidAt: string;
  cashierName: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  /** false = nothing in this order is made in the kitchen: it starts as READY and never appears on the kitchen screen. */
  needsKitchen: boolean;
  orderStatus: OrderStatus;
  /** Reject flow: the kitchen rejected the order and the counter has not decided yet (REJECT_PENDING) or has confirmed it (REJECTED). */
  statusBeforeReject: OrderStatus | null;
  rejectReasons: string[];
  rejectNote: string | null;
  rejectedByName: string | null;
  rejectedAt: string | null;
  rejectResolution: string | null;
  rejectResolutionNote: string | null;
  rejectConfirmedByName: string | null;
  rejectConfirmedAt: string | null;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  /** GRAB / LINEMAN / SHOPEEFOOD when paymentMethod is DELIVERY (null for other methods and older Delivery orders). */
  deliveryPlatform: string | null;
  /** The order code from the delivery app (Delivery orders, optional). */
  externalOrderRef: string | null;
  /** "Add to bill": set on an order added later to an unpaid Pay Later bill; the bill's first order (null otherwise). */
  billOrderId: string | null;
  billOrderNumber: string | null;
  /** Menu price. For a Delivery order totalAmount is the price typed from the app instead. */
  subtotal: number;
  totalAmount: number;
  cashierName: string;
  kitchenAcceptedByName: string | null;
  voidReason: string | null;
  paidAt: string | null;
  /** Split pay: what has been paid of this order so far (0 when paid in one go or not at all). */
  paidAmount: number;
  /** Split pay parts of the bill, on the bill's first order only. */
  payments: SplitPayment[];
  createdAt: string;
  items: OrderItem[];
}

export interface StockWarning {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  shortBy: number;
}

export type ShiftDuty = 'LINE_COOK' | 'CASHIER' | 'PREP' | 'MANAGER_ON_DUTY';
export type AttendanceStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

export const DUTY_LABEL: Record<ShiftDuty, string> = {
  LINE_COOK: 'Line Cook',
  CASHIER: 'Cashier',
  PREP: 'Prep',
  MANAGER_ON_DUTY: 'Manager on Duty',
};

export interface Attendance {
  id: string;
  status: AttendanceStatus;
  clockInAt: string;
  clockOutAt: string | null;
  late: boolean;
}

export interface Shift {
  id: string;
  staffId: string;
  staffName: string;
  date: string; // YYYY-MM-DD (Bangkok)
  start: string; // HH:mm (Bangkok)
  end: string;
  duty: ShiftDuty;
  isHeadShift: boolean;
  attendance: Attendance | null;
}

export interface Ingredient {
  id: string;
  name: string;
  unit: string;
  defaultShelfLifeDays: number;
  type: IngredientType;
  onHand: number;
  minStockThreshold: number;
}

export interface ExpiringBatch {
  id: string;
  batchCode: string;
  ingredientName: string;
  unit: string;
  remainingQuantity: number;
  expiresAt: string;
  daysLeft: number;
  expired: boolean;
}

export interface AdminRecipeLine {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  shelfLifeDays: number;
  quantityRequired: number;
}

export interface AdminSize {
  size: PizzaSize;
  price: number;
  /** Fraction of the recipe used per unit: Medium 1, Small e.g. 0.6, Slice e.g. 0.125. */
  portionFactor: number;
  isActive: boolean;
}

export interface AdminMenu {
  id: string;
  name: string;
  category: MenuCategory;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isActive: boolean;
  isHalfHalf: boolean;
  needsKitchen: boolean;
  sizes: AdminSize[];
  recipe: AdminRecipeLine[];
}

export interface AdminIngredient {
  id: string;
  name: string;
  unit: string;
  minStockThreshold: number;
  defaultShelfLifeDays: number;
  alertBeforeExpiryDays: number;
  type: IngredientType;
  isActive: boolean;
}

export interface AdminBatch {
  id: string;
  batchCode: string;
  ingredientName: string;
  type: IngredientType;
  unit: string;
  remainingQuantity: number;
  expiresAt: string | null; // null = no expiry (supplies)
}

export interface DashboardSummary {
  generatedAt: string;
  /** The Bangkok day shown, 'YYYY-MM-DD'. */
  viewDate: string;
  /** false = a past day (read-only history: no live refresh, no stock alerts, no Void). */
  isToday: boolean;
  kpis: {
    salesToday: number;
    paidOrders: number;
    totalOrders: number;
    avgTicket: number;
    vsLastWeekPct: number | null;
    vsLastWeekLabel: string;
    alertCount: number;
    expiringCount: number;
    lowStockCount: number;
  };
  staff: { scheduled: number; clockedIn: number; verified: number; pending: number };
  paymentMix: Array<{ method: SingleMethod; amount: number; orders: number }>;
  /** Delivery sales split by platform; platform null = older orders made before platforms were recorded. */
  deliveryBreakdown: Array<{ platform: string | null; label: string; amount: number; orders: number }>;
  topPizzas: Array<{ name: string; quantity: number; revenue: number }>;
  alerts: Array<{ ingredient: string; type: IngredientType; unit: string; onHand: number; threshold: number; kind: 'LOW_STOCK' | 'EXPIRING'; daysLeft: number | null }>;
  feed: Array<{ id: string; action: string; title: string; detail: string; createdAt: string }>;
}
