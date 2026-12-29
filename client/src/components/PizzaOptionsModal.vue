<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import MenuPhoto from '@/components/MenuPhoto.vue';
import { useScrollLock } from '@/lib/scrollLock';
import { formatTHBLong } from '@/lib/format';
import { HALF_HALF_SIZES, SIZE_LABEL } from '@/lib/types';
import type { MenuItem, PizzaSize } from '@/lib/types';
import type { LineOptions } from '@/stores/cart';

/**
 * Options window opened from a POS pizza card:
 *  - normal pizza: pick the size (if it has sizes) and optionally tick add-ons, on one screen
 *  - Half & Half: step 1 picks the tray size and the pizza on each half; step 2 picks add-ons
 * Nothing ticked = no add-ons (the default). Ticked add-ons are saved on the order and shown to the kitchen.
 */
const props = defineProps<{ menu: MenuItem; pizzas: MenuItem[]; addOns: MenuItem[] }>();
const emit = defineEmits<{ close: []; confirm: [options: LineOptions] }>();
useScrollLock(); // the page behind stays put while this dialog is open

const halfHalf = computed(() => props.menu.isHalfHalf);
const sizes = computed(() => props.menu.sizes.filter((s) => !halfHalf.value || HALF_HALF_SIZES.includes(s.size)));
const hasSizes = computed(() => sizes.value.length > 0);
const size = ref<PizzaSize | null>(hasSizes.value ? (sizes.value.find((s) => s.size === 'MEDIUM') ?? sizes.value[0]).size : null);
const basePrice = computed(() => (size.value ? (sizes.value.find((s) => s.size === size.value)?.price ?? props.menu.price) : props.menu.price));

// Half & Half: only pizzas that are actually sold in the chosen size can go on a half.
const flavours = computed(() =>
  props.pizzas.filter((p) => !!size.value && p.sizes.some((s) => s.size === size.value)).sort((a, b) => a.name.localeCompare(b.name)),
);
const first = ref<string | null>(null);
const second = ref<string | null>(null);
watch(size, () => {
  const ok = new Set(flavours.value.map((f) => f.id));
  if (first.value && !ok.has(first.value)) first.value = null;
  if (second.value && !ok.has(second.value)) second.value = null;
});
const byId = (id: string | null) => flavours.value.find((f) => f.id === id) ?? null;
const halvesReady = computed(() => !halfHalf.value || (!!first.value && !!second.value && first.value !== second.value));
const halvesSummary = computed(() => `${byId(first.value)?.name ?? '…'} + ${byId(second.value)?.name ?? '…'}`);

// Add-ons
const addOnList = computed(() => [...props.addOns].sort((a, b) => a.name.localeCompare(b.name)));
const hasAddOns = computed(() => addOnList.value.length > 0);
const ticked = ref<string[]>([]);
const isOn = (id: string) => ticked.value.includes(id);
const toggle = (id: string) => (ticked.value = isOn(id) ? ticked.value.filter((x) => x !== id) : [...ticked.value, id]);
const addOnTotal = computed(() => addOnList.value.filter((a) => isOn(a.id)).reduce((s, a) => s + a.price, 0));
const total = computed(() => basePrice.value + addOnTotal.value);

// Half & Half with add-ons is two steps; everything else is one screen.
const step = ref<1 | 2>(1);
const twoStep = computed(() => halfHalf.value && hasAddOns.value);
const showAddOns = computed(() => hasAddOns.value && (!halfHalf.value || step.value === 2));

function primary() {
  if (!halvesReady.value) return;
  if (twoStep.value && step.value === 1) {
    step.value = 2;
    return;
  }
  const a = byId(first.value);
  const b = byId(second.value);
  emit('confirm', {
    price: basePrice.value,
    ...(size.value ? { size: size.value } : {}),
    ...(halfHalf.value && a && b ? { halves: [a, b] as [MenuItem, MenuItem] } : {}),
    addOns: addOnList.value.filter((x) => isOn(x.id)),
  });
}
const primaryLabel = computed(() => (twoStep.value && step.value === 1 ? 'Next: add-ons' : 'Add to order'));
const primaryIcon = computed(() => (twoStep.value && step.value === 1 ? 'arrow_forward' : 'add_shopping_cart'));

const onKey = (e: KeyboardEvent) => e.key === 'Escape' && emit('close');
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const pill = 'min-h-[48px] shrink-0 px-gutter-md rounded-full border font-label text-label-md transition-colors text-left';
const eyebrow = computed(() => (halfHalf.value ? (step.value === 2 ? 'Half & Half · add-ons' : 'Half & Half') : hasSizes.value ? 'Choose size' : 'Options'));
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div
      role="dialog"
      aria-modal="true"
      :aria-label="halfHalf ? 'Choose size, flavours and add-ons' : 'Choose size and add-ons'"
      class="relative w-full p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-lg overflow-hidden max-h-[92vh]"
      :class="halfHalf ? 'max-w-2xl h-[640px]' : 'max-w-md'"
    >
      <div class="flex items-start justify-between gap-gutter-sm shrink-0">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-brand-yellow uppercase">{{ eyebrow }}</span>
          <h2 class="font-headline text-headline-md uppercase">{{ menu.name }}</h2>
        </div>
        <button type="button" aria-label="Close" class="w-12 h-12 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>

      <!-- Size -->
      <div v-if="hasSizes && step === 1" class="flex flex-col gap-gutter-xs shrink-0">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Size</span>
        <div class="grid gap-gutter-sm" :class="sizes.length > 2 ? 'grid-cols-3' : sizes.length === 2 ? 'grid-cols-2' : 'grid-cols-1'" role="radiogroup" aria-label="Size">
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

      <!-- Half & Half step 1: the pizza on each half -->
      <div v-if="halfHalf && step === 1" class="grid grid-cols-2 gap-gutter-md flex-1 min-h-0">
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

      <!-- Half & Half step 2: what was chosen -->
      <div v-if="halfHalf && step === 2" class="shrink-0 p-gutter-md rounded-xl bg-dark-surface border border-dark-outline-variant flex flex-col">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ size ? SIZE_LABEL[size] : '' }}</span>
        <span class="font-title text-title-md">{{ halvesSummary }}</span>
      </div>

      <!-- Add-ons: optional, none ticked = nothing added -->
      <div v-if="showAddOns" class="flex flex-col gap-gutter-xs min-h-0" :class="halfHalf ? 'flex-1' : ''">
        <div class="flex items-center justify-between shrink-0">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Add-ons <span class="normal-case">(optional)</span></span>
          <span v-if="ticked.length" class="font-label text-label-sm text-brand-yellow tabular-nums">{{ ticked.length }} selected</span>
        </div>
        <!-- Small photo blocks; the list scrolls inside the window when there are many -->
        <div class="grid auto-rows-max gap-gutter-sm overflow-y-auto pr-gutter-xs overscroll-contain min-h-0" :class="halfHalf ? 'flex-1 grid-cols-3 sm:grid-cols-4' : 'grid-cols-3 max-h-80'" role="group" aria-label="Add-ons">
          <button
            v-for="a in addOnList"
            :key="a.id"
            type="button"
            role="checkbox"
            :aria-checked="isOn(a.id)"
            :aria-label="`${a.name} +${a.price}฿`"
            class="relative rounded-xl border-2 overflow-hidden flex flex-col text-left transition-colors"
            :class="isOn(a.id) ? 'border-brand-yellow bg-dark-surface-container-high' : 'border-dark-outline-variant bg-dark-surface hover:border-brand-yellow'"
            @click="toggle(a.id)"
          >
            <MenuPhoto :menu="a" small class="w-full h-20 shrink-0" />
            <span v-if="isOn(a.id)" class="absolute top-1 right-1 w-7 h-7 rounded-full bg-brand-yellow text-on-brand-yellow flex items-center justify-center shadow">
              <span class="material-symbols-outlined" style="font-size: 20px" aria-hidden="true">check</span>
            </span>
            <span class="flex-1 w-full p-gutter-sm flex flex-col justify-between gap-gutter-xs">
              <span class="font-label text-label-md leading-tight line-clamp-2">{{ a.name }}</span>
              <span class="font-title text-title-md text-brand-yellow tabular-nums">+{{ a.price.toLocaleString('en-US') }}฿</span>
            </span>
          </button>
        </div>
      </div>

      <div class="flex items-center justify-between gap-gutter-md pt-gutter-md border-t border-dark-outline-variant shrink-0">
        <div class="flex flex-col min-w-0">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase truncate">
            {{ size ? SIZE_LABEL[size] : menu.name }}<template v-if="addOnTotal"> · + add-ons {{ addOnTotal.toLocaleString('en-US') }}฿</template>
          </span>
          <span v-if="halfHalf && step === 1" class="font-title text-title-md truncate" :class="halvesReady ? '' : 'text-dark-on-surface-variant'">{{ halvesSummary }}</span>
          <span class="font-headline text-headline-md text-brand-yellow tabular-nums">{{ formatTHBLong(total) }}</span>
        </div>
        <div class="flex items-center gap-gutter-sm shrink-0">
          <button v-if="halfHalf && step === 2" type="button" class="min-h-[56px] px-gutter-lg rounded-full border border-dark-outline-variant hover:border-brand-yellow font-label text-label-lg" @click="step = 1">Back</button>
          <button
            type="button"
            :disabled="!halvesReady"
            class="min-h-[56px] px-gutter-xl rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition disabled:opacity-40 disabled:active:scale-100 flex items-center gap-gutter-sm"
            @click="primary"
          >
            <span class="material-symbols-outlined" aria-hidden="true">{{ primaryIcon }}</span>
            {{ primaryLabel }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
