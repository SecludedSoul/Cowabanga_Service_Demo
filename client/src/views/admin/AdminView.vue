<script setup lang="ts">
import { ref } from 'vue';
import DesktopShell from '@/components/DesktopShell.vue';
import IngredientsTab from './IngredientsTab.vue';
import MenusTab from './MenusTab.vue';
import StaffTab from './StaffTab.vue';
import StockAdjustTab from './StockAdjustTab.vue';

const tabs = [
  { key: 'menus', label: 'Menu & Recipes (BOM)' },
  { key: 'ingredients', label: 'Ingredients & Shelf-Life' },
  { key: 'staff', label: 'Staff & LINE' },
  { key: 'stock', label: 'Emergency Stock Adjust' },
] as const;
const tab = ref<(typeof tabs)[number]['key']>('menus');
</script>

<template>
  <DesktopShell>
    <header class="flex flex-col gap-gutter-xs">
      <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">Master data &amp; BOM</span>
      <h1 class="font-headline text-headline-lg uppercase">Admin master &amp; recipes</h1>
    </header>
    <div class="flex flex-wrap gap-gutter-sm" role="tablist">
      <button v-for="t in tabs" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key" class="min-h-[44px] px-gutter-lg rounded-full font-label text-label-md transition-colors" :class="tab === t.key ? 'bg-brand-yellow text-on-brand-yellow' : 'bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow'" @click="tab = t.key">{{ t.label }}</button>
    </div>
    <MenusTab v-if="tab === 'menus'" />
    <IngredientsTab v-else-if="tab === 'ingredients'" />
    <StaffTab v-else-if="tab === 'staff'" />
    <StockAdjustTab v-else />
  </DesktopShell>
</template>
