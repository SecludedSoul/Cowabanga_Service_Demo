<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { formatTHBLong } from '@/lib/format';
import { HALF_HALF_SIZES, SIZE_LABEL } from '@/lib/types';
import type { MenuItem, PizzaSize } from '@/lib/types';
import type { LineOptions } from '@/stores/cart';

/**
 * Options window opened from a POS menu card:
 *  - sized pizza: pick Small tray / Medium tray / Slice
 *  - Half & Half: pick the tray size, then which pizza goes on each half
 */
const props = defineProps<{ menu: MenuItem; pizzas: MenuItem[] }>();
const emit = defineEmits<{ close: []; confirm: [options: LineOptions] }>();

const halfHalf = computed(() => props.menu.isHalfHalf);
const sizes = computed(() => props.menu.sizes.filter((s) => !halfHalf.value || HALF_HALF_SIZES.includes(s.size)));
const size = ref<PizzaSize>((sizes.value.find((s) => s.size === 'MEDIUM') ?? sizes.value[0]).size);
const price = computed(() => sizes.value.find((s) => s.size === size.value)?.price ?? props.menu.price);

// Only pizzas that are actually sold in the chosen size can go on a half.
const flavours = computed(() =>
  props.pizzas.filter((p) => p.sizes.some((s) => s.size === size.value)).sort((a, b) => a.name.localeCompare(b.name)),
);
const first = ref<string | null>(null);
const second = ref<string | null>(null);

watch(size, () => {
  const ok = new Set(flavours.value.map((f) => f.id));
  if (first.value && !ok.has(first.value)) first.value = null;
  if (second.value && !ok.has(second.value)) second.value = null;
});

const byId = (id: string | null) => flavours.value.find((f) => f.id === id) ?? null;
const canConfirm = computed(() => !halfHalf.value || (!!first.value && !!second.value && first.value !== second.value));
const summary = computed(() => {
  const a = byId(first.value)?.name ?? '…';
  const b = byId(second.value)?.name ?? '…';
  return `${a} + ${b}`;
});

function confirm() {
  if (!canConfirm.value) return;
  const a = byId(first.value);
  const b = byId(second.value);
  emit('confirm', { size: size.value, price: price.value, ...(halfHalf.value && a && b ? { halves: [a, b] as [MenuItem, MenuItem] } : {}) });
}

const onKey = (e: KeyboardEvent) => e.key === 'Escape' && emit('close');
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const pill = 'min-h-[48px] shrink-0 px-gutter-md rounded-full border font-label text-label-md transition-colors text-left';
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70" @click="emit('close')"></div>
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="halfHalf ? 'Choose size and flavours' : 'Choose size'"
      class="relative w-full p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-lg overflow-hidden max-h-[92vh]"
      :class="halfHalf ? 'max-w-2xl h-[640px]' : 'max-w-md'"
    >
      <div class="flex items-start justify-between gap-gutter-sm shrink-0">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-brand-yellow uppercase">{{ halfHalf ? 'Half &amp; Half' : 'Choose size' }}</span>
          <h2 class="font-headline text-headline-md uppercase">{{ menu.name }}</h2>
        </div>
        <button type="button" aria-label="Close" class="w-12 h-12 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>

      <!-- Size -->
      <div class="flex flex-col gap-gutter-xs shrink-0">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Size</span>
        <div class="grid gap-gutter-sm" :class="sizes.length > 2 ? 'grid-cols-3' : 'grid-cols-2'" role="radiogroup" aria-label="Size">
          <button
            v-for="s in sizes"
            :key="s.size"
            type="button"
            role="radio"
            :aria-checked="size === s.size"
            class="min-h-[64px] rounded-xl border px-gutter-sm flex flex-col items-center justify-center transition-colors"
            :class="size === s.size ? 'bg-brand-yellow text-on-brand-yellow border-brand-yellow' : 'bg-dark-surface border-dark-outline-variant hover:border-brand-yellow'"
            @click="size = s.size"
          >
            <span class="font-label text-label-lg">{{ SIZE_LABEL[s.size] }}</span>
            <span class="font-title text-title-md tabular-nums">{{ s.price.toLocaleString('en-US') }}฿</span>
          </button>
        </div>
      </div>

      <!-- Half & Half flavours -->
      <div v-if="halfHalf" class="grid grid-cols-2 gap-gutter-md flex-1 min-h-0">
        <div v-for="(slot, idx) in [first, second]" :key="idx" class="flex flex-col gap-gutter-xs min-h-0">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase shrink-0">Half {{ idx + 1 }}</span>
          <div class="flex flex-col gap-gutter-xs flex-1 min-h-0 overflow-y-auto pr-gutter-xs overscroll-contain" role="radiogroup" :aria-label="`Half ${idx + 1} flavour`">
            <button
              v-for="f in flavours"
              :key="f.id"
              type="button"
              role="radio"
              :aria-checked="slot === f.id"
              :disabled="(idx === 0 ? second : first) === f.id"
              :class="[pill, slot === f.id ? 'bg-brand-yellow text-on-brand-yellow border-brand-yellow' : 'bg-dark-surface border-dark-outline-variant hover:border-brand-yellow disabled:opacity-30 disabled:hover:border-dark-outline-variant']"
              @click="idx === 0 ? (first = f.id) : (second = f.id)"
            >
              {{ f.name }}
            </button>
            <p v-if="!flavours.length" class="text-dark-on-surface-variant font-body text-body-sm">No pizza is sold in this size.</p>
          </div>
        </div>
      </div>

      <div class="flex items-center justify-between gap-gutter-md pt-gutter-md border-t border-dark-outline-variant shrink-0">
        <div class="flex flex-col min-w-0">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ SIZE_LABEL[size] }}</span>
          <span v-if="halfHalf" class="font-title text-title-md truncate" :class="canConfirm ? '' : 'text-dark-on-surface-variant'">{{ summary }}</span>
          <span class="font-headline text-headline-md text-brand-yellow tabular-nums">{{ formatTHBLong(price) }}</span>
        </div>
        <button
          type="button"
          :disabled="!canConfirm"
          class="min-h-[56px] px-gutter-xl rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition disabled:opacity-40 disabled:active:scale-100 flex items-center gap-gutter-sm shrink-0"
          @click="confirm"
        >
          <span class="material-symbols-outlined" aria-hidden="true">add_shopping_cart</span>
          Add to order
        </button>
      </div>
    </div>
  </div>
</template>
