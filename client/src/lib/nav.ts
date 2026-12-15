import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

/** The destinations of the desktop sidebar and of the POS rail (one list, so they never disagree). */
export const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', short: 'Dashboard', icon: 'dashboard' },
  { to: '/schedule', label: 'Schedule', short: 'Schedule', icon: 'calendar_month' },
  { to: '/menu-stock', label: 'Menu & Stock', short: 'Menu/Stock', icon: 'inventory_2' },
  { to: '/admin', label: 'Admin', short: 'Admin', icon: 'admin_panel_settings' },
  { to: '/pos', label: 'POS Launch', short: 'POS', icon: 'point_of_sale' },
] as const;

/** Only the destinations the signed-in role may open (the router guard and the API still enforce it). */
export function useVisibleNav() {
  const auth = useAuthStore();
  const router = useRouter();
  return computed(() =>
    NAV_ITEMS.filter((n) => {
      const allowed = router.resolve(n.to).meta.allowedRoles;
      return !allowed || (auth.user && allowed.includes(auth.user.role));
    }),
  );
}
