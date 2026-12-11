export type UserRole = 'OWNER' | 'MANAGER' | 'ADMIN' | 'CASHIER' | 'STAFF';
export type MenuCategory = 'SIGNATURE_PIZZA' | 'DRINK' | 'ADD_ON';
export type OrderStatus = 'NEW' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED';
export type PaymentStatus = 'UNPAID' | 'PAID' | 'VOID';
export type PaymentMethod = 'CASH' | 'PROMPTPAY' | 'CARD';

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
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  orderStatus: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  subtotal: number;
  totalAmount: number;
  cashierName: string;
  kitchenAcceptedByName: string | null;
  voidReason: string | null;
  paidAt: string | null;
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

export interface AdminMenu {
  id: string;
  name: string;
  category: MenuCategory;
  description: string | null;
  price: number;
  imageUrl: string | null;
  isActive: boolean;
  recipe: AdminRecipeLine[];
}

export interface AdminIngredient {
  id: string;
  name: string;
  unit: string;
  minStockThreshold: number;
  defaultShelfLifeDays: number;
  alertBeforeExpiryDays: number;
  isActive: boolean;
}

export interface AdminBatch {
  id: string;
  batchCode: string;
  ingredientName: string;
  unit: string;
  remainingQuantity: number;
  expiresAt: string;
}

export interface DashboardSummary {
  generatedAt: string;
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
  paymentMix: Array<{ method: PaymentMethod; amount: number; orders: number }>;
  topPizzas: Array<{ name: string; quantity: number; revenue: number }>;
  alerts: Array<{ ingredient: string; unit: string; onHand: number; threshold: number; kind: 'LOW_STOCK' | 'EXPIRING'; daysLeft: number | null }>;
  feed: Array<{ id: string; action: string; title: string; detail: string; createdAt: string }>;
}
