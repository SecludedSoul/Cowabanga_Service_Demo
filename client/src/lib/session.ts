import type { Router } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useCartStore } from '@/stores/cart';
import { useOrdersStore } from '@/stores/orders';

/**
 * Sign out of any screen. Also empties what the previous person left in the browser (an unsent cart, the live
 * order list) so the next person on a shared iPad or phone does not inherit it, and closes the live feed.
 */
export async function signOutAndLeave(router: Router) {
  const orders = useOrdersStore();
  orders.disconnect();
  orders.orders = [];
  useCartStore().clear();
  await useAuthStore().logout();
  await router.push('/login');
}
