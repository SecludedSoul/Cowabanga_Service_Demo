<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useScrollLock } from '@/lib/scrollLock';
import { formatTHBLong } from '@/lib/format';

/**
 * Cash calculator: the cashier enters what the customer handed over and sees the change to give back.
 * It only helps at the counter; the order itself is paid for the exact total (the amount received is not stored).
 */
const props = defineProps<{ total: number; title: string; confirmLabel: string }>();
const emit = defineEmits<{ close: []; confirm: [result: { received: number; change: number }] }>();
useScrollLock(); // the page behind stays put while this dialog is open

// What the cashier typed, as text so "12." and "12.5" behave naturally. At most 2 decimals, 7 integer digits.
const typed = ref('');
const cents = (n: number) => Math.round(n * 100);
const fmt = (satang: number) => formatTHBLong(satang / 100);

const dueCents = computed(() => cents(props.total));
const receivedCents = computed(() => (typed.value ? cents(Number(typed.value)) : 0));
const diff = computed(() => receivedCents.value - dueCents.value);
const enough = computed(() => receivedCents.value >= dueCents.value && receivedCents.value > 0);

function press(key: string) {
  if (key === '.') {
    if (typed.value.includes('.')) return;
    typed.value = (typed.value || '0') + '.';
    return;
  }
  const [int, dec] = (typed.value + key).split('.');
  if (dec !== undefined ? dec.length > 2 : int.replace(/^0+(?=\d)/, '').length > 7) return;
  typed.value = typed.value === '0' && key !== '.' ? key : typed.value + key;
}
const back = () => (typed.value = typed.value.slice(0, -1));
const clear = () => (typed.value = '');
const exact = () => (typed.value = String(props.total));
/** Banknote shortcuts add to what was typed (customers often pay with several notes). */
const addNote = (n: number) => (typed.value = String(Math.round(((Number(typed.value) || 0) + n) * 100) / 100));
function confirm() {
  if (enough.value) emit('confirm', { received: receivedCents.value / 100, change: diff.value / 100 });
}

function onKey(e: KeyboardEvent) {
  if (/^\d$/.test(e.key) || e.key === '.') press(e.key);
  else if (e.key === 'Backspace') back();
  else if (e.key === 'Enter') confirm();
  else if (e.key === 'Escape') emit('close');
  else return;
  e.preventDefault();
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '00', '.'];
const notes = [20, 50, 100, 500, 1000];
const keyBtn = 'min-h-[64px] rounded-xl bg-dark-surface border border-dark-outline-variant font-title text-title-lg tabular-nums active:scale-95 transition hover:border-brand-yellow';
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div role="dialog" aria-modal="true" :aria-label="title" class="relative w-full max-w-md max-h-[96vh] overflow-y-auto overscroll-contain p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md">
      <div class="flex items-start justify-between gap-gutter-sm">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-brand-yellow uppercase">Cash payment</span>
          <h2 class="font-headline text-headline-md uppercase">{{ title }}</h2>
        </div>
        <button type="button" aria-label="Close" class="w-12 h-12 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>

      <!-- Amounts -->
      <div class="rounded-xl bg-dark-surface border border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
        <div class="flex items-center justify-between">
          <span class="font-label text-label-md text-dark-on-surface-variant uppercase">Total due</span>
          <span class="font-headline text-headline-md tabular-nums">{{ fmt(dueCents) }}</span>
        </div>
        <div class="flex items-center justify-between">
          <span class="font-label text-label-md text-dark-on-surface-variant uppercase">Received</span>
          <span class="font-headline text-headline-lg tabular-nums text-brand-yellow" aria-live="polite">{{ typed ? fmt(receivedCents) : '—' }}</span>
        </div>
        <div class="flex items-center justify-between pt-gutter-sm border-t border-dark-outline-variant" aria-live="polite">
          <span class="font-label text-label-md uppercase" :class="typed && !enough ? 'text-danger' : 'text-dark-on-surface-variant'">{{ typed && !enough ? 'Still to pay' : 'Change' }}</span>
          <span class="font-headline text-headline-lg tabular-nums" :class="!typed ? 'text-dark-on-surface-variant' : enough ? 'text-success' : 'text-danger'">
            {{ !typed ? '—' : enough ? fmt(diff) : fmt(-diff) }}
          </span>
        </div>
      </div>

      <!-- Banknotes -->
      <div class="grid grid-cols-6 gap-gutter-xs">
        <button type="button" class="min-h-[48px] rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md col-span-1" @click="exact">Exact</button>
        <button v-for="n in notes" :key="n" type="button" class="min-h-[48px] rounded-full bg-dark-surface border border-dark-outline-variant hover:border-brand-yellow font-label text-label-md tabular-nums" @click="addNote(n)">+{{ n }}</button>
      </div>

      <!-- Keypad -->
      <div class="grid grid-cols-3 gap-gutter-sm">
        <button v-for="k in keys" :key="k" type="button" :class="keyBtn" @click="k === '00' ? (press('0'), press('0')) : press(k)">{{ k }}</button>
        <button type="button" :class="keyBtn" aria-label="Clear" @click="clear">C</button>
        <button type="button" :class="[keyBtn, 'col-span-2']" aria-label="Backspace" @click="back"><span class="material-symbols-outlined align-middle" aria-hidden="true">backspace</span></button>
      </div>

      <button
        type="button"
        :disabled="!enough"
        class="w-full min-h-[56px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition disabled:opacity-40 disabled:active:scale-100 flex items-center justify-center gap-gutter-sm"
        @click="confirm"
      >
        <span class="material-symbols-outlined" aria-hidden="true">payments</span>
        {{ confirmLabel }}
      </button>
    </div>
  </div>
</template>
