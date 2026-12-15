<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import BrandLogo from '@/components/BrandLogo.vue';
import { signOutAndLeave } from '@/lib/session';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const nav = [
  { to: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
  { to: '/schedule', label: 'Schedule', icon: 'calendar_month' },
  { to: '/menu-stock', label: 'Menu & Stock', icon: 'inventory_2' },
  { to: '/admin', label: 'Admin', icon: 'admin_panel_settings' },
  { to: '/pos', label: 'POS Launch', icon: 'point_of_sale' },
];
// Only list destinations this role may open (router guard + API still enforce it).
const visible = computed(() =>
  nav.filter((n) => {
    const allowed = router.resolve(n.to).meta.allowedRoles;
    return !allowed || (auth.user && allowed.includes(auth.user.role));
  }),
);

const signOut = () => signOutAndLeave(router);
</script>

<template>
  <div class="min-h-screen grid grid-cols-[232px_1fr]">
    <aside class="bg-dark-surface-container-lowest border-r border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-lg sticky top-0 h-screen">
      <div class="flex flex-col gap-gutter-xs">
        <BrandLogo height-class="h-12" />
        <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">{{ auth.user?.role }} command</span>
      </div>
      <nav aria-label="Main" class="flex flex-col gap-gutter-sm">
        <RouterLink
          v-for="n in visible"
          :key="n.to"
          :to="n.to"
          class="min-h-[44px] px-gutter-md rounded-full flex items-center gap-gutter-sm font-label text-label-md transition-colors"
          :class="route.path === n.to ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant hover:text-dark-on-surface'"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ n.icon }}</span>
          {{ n.label }}
        </RouterLink>
      </nav>
      <div class="mt-auto flex flex-col gap-gutter-sm">
        <div class="p-gutter-sm rounded-lg bg-dark-surface-container border border-dark-outline-variant">
          <p class="font-label text-label-md truncate">{{ auth.user?.displayName }}</p>
        </div>
        <button type="button" class="min-h-[44px] rounded-full border border-dark-outline-variant hover:border-brand-yellow font-label text-label-md flex items-center justify-center gap-gutter-xs" @click="signOut">
          <span class="material-symbols-outlined" aria-hidden="true">logout</span> Sign out
        </button>
      </div>
    </aside>
    <main class="p-gutter-xl flex flex-col gap-gutter-lg min-w-0">
      <slot />
    </main>
  </div>
</template>
