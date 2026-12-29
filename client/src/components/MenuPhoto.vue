<script setup lang="ts">
import { ref, watch } from 'vue';
import type { MenuItem } from '@/lib/types';

/** Photo of a menu item; the parent gives the frame its size with a class. Used by the POS cards and the add-on blocks. */
const props = defineProps<{ menu: MenuItem; small?: boolean }>();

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

const fallbackIcon = (c: MenuItem['category']) =>
  c === 'DRINK' ? 'local_drink' : c === 'ADD_ON' ? 'water_drop' : 'local_pizza';
</script>

<template>
  <div v-if="menu.imageUrl && !failed" class="relative overflow-hidden">
    <template v-if="whole">
      <div class="absolute inset-y-0 left-0 w-1/2" :style="edge('left')"></div>
      <div class="absolute inset-y-0 right-0 w-1/2" :style="edge('right')"></div>
    </template>
    <img :src="menu.imageUrl" :alt="menu.name" loading="lazy" class="absolute inset-0 w-full h-full" :class="whole ? 'object-contain' : 'object-cover'" @load="onLoad" @error="failed = true" />
  </div>
  <div
    v-else
    class="flex flex-col items-center justify-center gap-gutter-xs bg-dark-surface-container-high border-b border-dark-outline-variant"
    role="img"
    :aria-label="`${menu.name} (no photo)`"
  >
    <span class="material-symbols-outlined text-brand-yellow opacity-80" :style="{ fontSize: small ? '32px' : '44px' }">{{ fallbackIcon(menu.category) }}</span>
    <img v-if="!small" src="/images/logo.png" alt="" class="h-5 w-auto opacity-40" />
  </div>
</template>
