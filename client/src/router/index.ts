import { createRouter, createWebHistory, type LocationQueryValue } from 'vue-router';
import { LIFF_MOCK, MOCK_STAFF, useAuthStore } from '@/stores/auth';
import type { UserRole } from '@/lib/types';

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean;
    allowedRoles?: UserRole[];
  }
}

export function homeFor(role: UserRole): string {
  switch (role) {
    case 'STAFF':
      return '/liff/orders';
    case 'ADMIN':
      return '/admin';
    case 'OWNER':
    case 'MANAGER':
      return '/dashboard';
    default:
      return '/pos';
  }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/dashboard' }, // guard re-routes by role
    { path: '/login', component: () => import('@/views/LoginView.vue'), meta: { public: true } },
    {
      path: '/pos',
      component: () => import('@/views/pos/PosView.vue'),
      meta: { allowedRoles: ['CASHIER', 'MANAGER', 'OWNER'] },
    },
    {
      path: '/liff/orders',
      component: () => import('@/views/liff/LiffOrdersView.vue'),
      meta: { allowedRoles: ['STAFF', 'MANAGER', 'OWNER'] },
    },

    { path: '/dashboard', component: () => import('@/views/dashboard/DashboardView.vue'), meta: { allowedRoles: ['OWNER', 'MANAGER'] } },
    { path: '/schedule', component: () => import('@/views/schedule/ScheduleView.vue'), meta: { allowedRoles: ['MANAGER', 'OWNER'] } },
    // Back office (accounts, LINE): ADMIN and OWNER only. The API behind it (/api/admin/staff) enforces the same.
    { path: '/admin', component: () => import('@/views/admin/AdminView.vue'), meta: { allowedRoles: ['ADMIN', 'OWNER'] } },
    // Menu, recipes, ingredients, stock adjust. Same roles as before the split (the /api/admin routes behind it allow only these two).
    { path: '/menu-stock', component: () => import('@/views/menustock/MenuStockView.vue'), meta: { allowedRoles: ['ADMIN', 'OWNER'] } },
    // Opened from the invite link an admin sends: links this LINE account to a staff account (no sign-in needed first).
    { path: '/liff/link', component: () => import('@/views/liff/LiffLinkView.vue'), meta: { public: true } },
    { path: '/liff/clock-in', component: () => import('@/views/liff/LiffClockInView.vue'), meta: { allowedRoles: ['STAFF'] } },
    { path: '/liff/stock', component: () => import('@/views/liff/LiffStockView.vue'), meta: { allowedRoles: ['STAFF', 'ADMIN', 'MANAGER'] } },

    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

// Layer 1 of two-layer RBAC (the API enforces the same rules independently).
router.beforeEach(async (to) => {
  // A LIFF link such as https://liff.line.me/<id>/liff/orders opens the LIFF app's Endpoint URL (the site root) with the wanted
  // page in the `liff.state` query. Go straight to that page (only in-app paths: never an address on another site).
  const wanted = to.query['liff.state'];
  if (typeof wanted === 'string' && wanted.startsWith('/') && !wanted.startsWith('//') && !wanted.includes('\\')) {
    // Everything else LINE put on the address MUST go with us: after a LINE sign-in it carries the sign-in `code`, `state`,
    // `liffClientId` and `liffRedirectUri` (and inside the LINE app the address `#hash` holds the access and context tokens).
    // LINE's SDK reads them when it starts; dropping them (as this redirect used to) leaves the person signed out, which is what
    // made the invite page go round in circles. Only `liff.state` is removed: the SDK would otherwise navigate by itself again.
    const target = new URL(wanted, 'http://liff.invalid');
    const query: Record<string, LocationQueryValue | LocationQueryValue[]> = {};
    for (const [k, v] of Object.entries(to.query)) if (k !== 'liff.state') query[k] = v;
    target.searchParams.forEach((v, k) => {
      query[k] = v; // the wanted page's own parameters (for example the invite token) win
    });
    return { path: target.pathname, query, hash: to.hash || target.hash, replace: true };
  }

  const auth = useAuthStore();
  if (!auth.loaded) await auth.fetchMe();

  const isLiff = to.path.startsWith('/liff/') && !to.meta.public;

  if (!auth.user && isLiff) {
    try {
      if (LIFF_MOCK) await auth.loginAsMockStaff(MOCK_STAFF[0].lineUserId);
      else await auth.loginWithLiff();
    } catch (err) {
      console.error('LIFF sign-in failed', err);
    }
  }

  if (to.meta.public) {
    return auth.user && to.path === '/login' ? homeFor(auth.user.role) : true;
  }
  if (!auth.user) return { path: '/login', query: { redirect: to.fullPath } };

  if (to.path === '/' ) return homeFor(auth.user.role);
  const allowed = to.meta.allowedRoles;
  if (allowed && !allowed.includes(auth.user.role)) return homeFor(auth.user.role);
  return true;
});
