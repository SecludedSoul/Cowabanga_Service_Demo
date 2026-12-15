<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useVisibleNav } from '@/lib/nav';

// Slim icon rail for the POS page: managers and owners can jump to another page without using Back.
// A cashier can only open the POS, so for them nothing is drawn. Hidden on phones (the POS is a tablet/desktop screen).
const route = useRoute();
const visible = useVisibleNav();
const show = computed(() => visible.value.length > 1);
</script>

<template>
  <nav v-if="show" aria-label="Main" class="hidden md:flex shrink-0 w-[84px] h-dvh sticky top-0 z-20 flex-col items-stretch gap-gutter-xs p-gutter-xs bg-dark-surface-container-lowest border-r border-dark-outline-variant overflow-y-auto">
    <RouterLink
      v-for="n in visible"
      :key="n.to"
      :to="n.to"
      class="min-h-[64px] px-gutter-xs rounded-lg flex flex-col items-center justify-center gap-[2px] font-label text-[11px] leading-tight text-center transition-colors"
      :class="route.path === n.to ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant hover:text-dark-on-surface'"
      :aria-current="route.path === n.to ? 'page' : undefined"
    >
      <span class="material-symbols-outlined" aria-hidden="true">{{ n.icon }}</span>
      {{ n.short }}
    </RouterLink>
  </nav>
</template>
