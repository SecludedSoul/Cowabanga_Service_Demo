<script setup lang="ts">
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useVisibleNav } from '@/lib/nav';
import BrandLogo from '@/components/BrandLogo.vue';
import { signOutAndLeave } from '@/lib/session';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const visible = useVisibleNav();

const signOut = () => signOutAndLeave(router);
</script>

<template>
  <div class="min-h-screen md:grid md:grid-cols-[232px_1fr]">
    <!-- Phones: the sidebar becomes a bar on top, so the page gets the full width -->
    <header class="md:hidden sticky top-0 z-20 bg-dark-surface-container-lowest border-b border-dark-outline-variant px-gutter-sm py-gutter-xs flex flex-col gap-gutter-xs">
      <div class="flex items-center justify-between gap-gutter-sm">
        <BrandLogo height-class="h-9" />
        <span class="ml-auto min-w-0 font-label text-label-md truncate">{{ auth.user?.displayName }}</span>
        <button type="button" aria-label="Sign out" class="w-11 h-11 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="signOut">
          <span class="material-symbols-outlined" aria-hidden="true">logout</span>
        </button>
      </div>
      <nav aria-label="Main" class="flex gap-gutter-xs">
        <RouterLink
          v-for="n in visible"
          :key="n.to"
          :to="n.to"
          class="flex-1 min-w-0 min-h-[52px] rounded-lg flex flex-col items-center justify-center gap-[2px] font-label text-[11px] leading-tight text-center transition-colors"
          :class="route.path === n.to ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant'"
          :aria-current="route.path === n.to ? 'page' : undefined"
        >
          <span class="material-symbols-outlined" aria-hidden="true">{{ n.icon }}</span>
          {{ n.short }}
        </RouterLink>
      </nav>
    </header>
    <aside class="hidden md:flex bg-dark-surface-container-lowest border-r border-dark-outline-variant p-gutter-md flex-col gap-gutter-lg sticky top-0 h-screen">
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
    <main class="p-gutter-md md:p-gutter-xl flex flex-col gap-gutter-lg min-w-0">
      <slot />
    </main>
  </div>
</template>
