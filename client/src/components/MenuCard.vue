<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatTHB } from '@/lib/format';
import type { MenuItem } from '@/lib/types';

const props = defineProps<{ menu: MenuItem }>();
defineEmits<{ add: [menu: MenuItem] }>();

// null imageUrl or a 404 both end up on the branded fallback — never a broken-image icon.
const failed = ref(false);
// Wide photos (pizzas) fill the frame. Tall or square ones (bottles, cans, cups) would lose their top and bottom, so they are
// shown whole, and the photo's own left and right edges are stretched out to fill the sides: a white background stays white.
const whole = ref(false);
function onLoad(e: Event) {
  const img = e.target as HTMLImageElement;
  whole.value = img.naturalWidth / img.naturalHeight < 1.3;
}
watch(() => props.menu.imageUrl, () => {
  failed.value = false;
  whole.value = false;
});
const edge = (side: 'left' | 'right') => ({ backgroundImage: `url(${JSON.stringify(props.menu.imageUrl)})`, backgroundSize: '4000% 100%', backgroundPosition: `${side} center` });
// The frame grows with the card (144 px on an iPad), up to 224 px on a wide computer screen.
const frame = 'w-full aspect-[11/5] min-h-36 max-h-56';

// Sized items show their cheapest size ("from 100฿"); the options window opens on tap.
const priceText = computed(() => {
  const prices = props.menu.sizes.map((s) => s.price);
  if (!prices.length) return formatTHB(props.menu.price);
  const min = Math.min(...prices);
  return prices.length > 1 ? `from ${formatTHB(min)}` : formatTHB(min);
});

const fallbackIcon = (c: MenuItem['category']) =>
  c === 'DRINK' ? 'local_drink' : c === 'ADD_ON' ? 'water_drop' : 'local_pizza';
</script>

<template>
  <button
    type="button"
    class="text-left rounded-xl bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow active:scale-95 overflow-hidden flex flex-col transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-yellow"
    @click="$emit('add', menu)"
  >
    <div v-if="menu.imageUrl && !failed" class="relative overflow-hidden" :class="frame">
      <template v-if="whole">
        <div class="absolute inset-y-0 left-0 w-1/2" :style="edge('left')"></div>
        <div class="absolute inset-y-0 right-0 w-1/2" :style="edge('right')"></div>
      </template>
      <img :src="menu.imageUrl" :alt="menu.name" loading="lazy" class="absolute inset-0 w-full h-full" :class="whole ? 'object-contain' : 'object-cover'" @load="onLoad" @error="failed = true" />
    </div>
    <div
      v-else
      class="flex flex-col items-center justify-center gap-gutter-xs bg-dark-surface-container-high border-b border-dark-outline-variant"
      :class="frame"
      role="img"
      :aria-label="`${menu.name} (no photo)`"
    >
      <span class="material-symbols-outlined text-brand-yellow opacity-80" style="font-size: 44px">{{ fallbackIcon(menu.category) }}</span>
      <img src="/images/logo.png" alt="" class="h-5 w-auto opacity-40" />
    </div>

    <div class="p-gutter-md flex items-center justify-between gap-gutter-sm w-full">
      <div class="flex flex-col min-w-0">
        <span class="font-title text-title-md text-dark-on-surface truncate">{{ menu.name }}</span>
        <span v-if="menu.description" class="font-body text-body-sm text-dark-on-surface-variant truncate">{{ menu.description }}</span>
      </div>
      <span class="font-title text-title-lg text-brand-yellow tabular-nums shrink-0">{{ priceText }}</span>
    </div>
  </button>
</template>
