<script setup lang="ts">
import { computed } from 'vue';
import MenuPhoto from '@/components/MenuPhoto.vue';
import { formatTHB } from '@/lib/format';
import type { MenuItem } from '@/lib/types';

const props = defineProps<{ menu: MenuItem }>();
defineEmits<{ add: [menu: MenuItem] }>();

// The frame grows with the card (144 px on an iPad), up to 224 px on a wide computer screen.
const frame = 'w-full aspect-[11/5] min-h-36 max-h-56';

// Sized items show their cheapest size ("from 100฿"); the options window opens on tap.
const priceText = computed(() => {
  const prices = props.menu.sizes.map((s) => s.price);
  if (!prices.length) return formatTHB(props.menu.price);
  const min = Math.min(...prices);
  return prices.length > 1 ? `from ${formatTHB(min)}` : formatTHB(min);
});
</script>

<template>
  <button
    type="button"
    class="text-left rounded-xl bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow active:scale-95 overflow-hidden flex flex-col transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-yellow"
    @click="$emit('add', menu)"
  >
    <MenuPhoto :menu="menu" :class="frame" />

    <div class="p-gutter-md flex items-center justify-between gap-gutter-sm w-full">
      <div class="flex flex-col min-w-0">
        <span class="font-title text-title-md text-dark-on-surface truncate">{{ menu.name }}</span>
        <span v-if="menu.description" class="font-body text-body-sm text-dark-on-surface-variant truncate">{{ menu.description }}</span>
      </div>
      <span class="font-title text-title-lg text-brand-yellow tabular-nums shrink-0">{{ priceText }}</span>
    </div>
  </button>
</template>
