<script setup lang="ts">
import { ref } from 'vue';
import DesktopShell from '@/components/DesktopShell.vue';
import StaffTab from './StaffTab.vue';

// Back office: accounts and LINE (ADMIN and OWNER only). Menu, recipes and stock live on the Menu & Stock page.
const tabs = [{ key: 'staff', label: 'Staff & LINE' }] as const;
const tab = ref<(typeof tabs)[number]['key']>('staff');
</script>

<template>
  <DesktopShell>
    <header class="flex flex-col gap-gutter-xs">
      <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">Accounts &amp; system</span>
      <h1 class="font-headline text-headline-lg uppercase">Admin back office</h1>
    </header>
    <div class="flex flex-wrap gap-gutter-sm" role="tablist">
      <button v-for="t in tabs" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key" class="min-h-[44px] px-gutter-lg rounded-full font-label text-label-md transition-colors" :class="tab === t.key ? 'bg-brand-yellow text-on-brand-yellow' : 'bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow'" @click="tab = t.key">{{ t.label }}</button>
    </div>
    <StaffTab v-if="tab === 'staff'" />
  </DesktopShell>
</template>
