<script setup lang="ts">
defineProps<{ tone: 'success' | 'warning' | 'danger' | 'neutral' | 'yellow' }>();
</script>

<template>
  <span
    class="inline-flex items-center px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm uppercase whitespace-nowrap"
    :class="{
      'bg-success text-on-success': tone === 'success',
      'bg-warning text-on-warning': tone === 'warning',
      'bg-danger text-on-danger': tone === 'danger',
      'bg-brand-yellow text-on-brand-yellow': tone === 'yellow',
      'bg-dark-surface-container-high border border-dark-outline-variant text-dark-on-surface': tone === 'neutral',
    }"
  >
    <slot />
  </span>
</template>
