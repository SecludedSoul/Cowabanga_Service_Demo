<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import { TYPE_LABEL } from '@/lib/types';
import type { AdminBatch } from '@/lib/types';
import SearchBox from '@/components/SearchBox.vue';
import { matchesQuery } from '@/lib/search';

const batches = ref<AdminBatch[]>([]);
const selectedId = ref('');
const newQuantity = ref<number | null>(null);
const reason = ref('');
const busy = ref(false);
const toast = ref<{ ok: boolean; text: string } | null>(null);

const search = ref('');
const shownBatches = computed(() => batches.value.filter((b) => matchesQuery(search.value, b.ingredientName, b.batchCode, TYPE_LABEL[b.type])));
const selected = computed(() => batches.value.find((b) => b.id === selectedId.value) ?? null);
const delta = computed(() =>
  selected.value && newQuantity.value !== null ? Math.round((newQuantity.value - selected.value.remainingQuantity) * 100) / 100 : 0,
);
const canSubmit = computed(
  () => !!selected.value && newQuantity.value !== null && newQuantity.value >= 0 && delta.value !== 0 && reason.value.trim().length >= 3 && !busy.value,
);
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');
const exp = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' }).format(new Date(iso));

async function load() {
  try {
    batches.value = (await api<{ batches: AdminBatch[] }>('/admin/stock/batches')).batches;
  } catch (e) {
    toast.value = { ok: false, text: msg(e) };
  }
}
function pick(b: AdminBatch) {
  selectedId.value = b.id;
  newQuantity.value = b.remainingQuantity;
  toast.value = null;
}
async function submit() {
  if (!canSubmit.value || !selected.value) return;
  busy.value = true;
  try {
    await api('/admin/stock/adjust', { body: { batchId: selected.value.id, newQuantity: newQuantity.value, reason: reason.value.trim() } });
    toast.value = {
      ok: true,
      text: `${selected.value.ingredientName} adjusted by ${delta.value > 0 ? '+' : ''}${delta.value} ${selected.value.unit}. Logged to the audit trail.`,
    };
    selectedId.value = '';
    newQuantity.value = null;
    reason.value = '';
    await load();
  } catch (e) {
    toast.value = { ok: false, text: msg(e) };
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>

<template>
  <div class="grid grid-cols-[3fr_2fr] gap-gutter-md items-start">
    <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="Active batches">
      <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Live batches</span><h2 class="font-headline text-headline-md uppercase">Pick a batch to correct</h2></div>
      <SearchBox v-model="search" placeholder="Search batches (ingredient, batch code, kind)…" label="Search batches" />
      <div class="overflow-y-auto overscroll-contain max-h-[calc(100vh-300px)] min-h-[200px]">
      <table class="w-full text-left">
        <thead class="sticky top-0 bg-dark-surface-container-low z-10"><tr class="font-label text-label-sm text-dark-on-surface-variant uppercase border-b border-dark-outline-variant"><th class="pb-gutter-sm">Ingredient</th><th class="pb-gutter-sm">Batch</th><th class="pb-gutter-sm text-right">On record</th><th class="pb-gutter-sm text-right">Expires</th></tr></thead>
        <tbody>
          <tr v-for="b in shownBatches" :key="b.id" tabindex="0" class="border-b border-dark-outline-variant cursor-pointer" :class="b.id === selectedId ? 'bg-dark-surface-container-high' : 'hover:bg-dark-surface-container'" @click="pick(b)" @keydown.enter="pick(b)">
            <td class="py-gutter-sm pr-gutter-sm font-title text-title-md" :class="b.id === selectedId ? 'text-brand-yellow' : ''">{{ b.ingredientName }} <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ TYPE_LABEL[b.type] }}</span></td>
            <td class="py-gutter-sm pr-gutter-sm font-body text-body-sm text-dark-on-surface-variant tabular-nums">{{ b.batchCode }}</td>
            <td class="py-gutter-sm pr-gutter-sm text-right font-title text-title-md tabular-nums">{{ b.remainingQuantity }} {{ b.unit }}</td>
            <td class="py-gutter-sm text-right font-body text-body-sm text-dark-on-surface-variant tabular-nums">{{ b.expiresAt ? exp(b.expiresAt) : 'No expiry' }}</td>
          </tr>
          <tr v-if="!shownBatches.length"><td colspan="4" class="py-gutter-xl text-center text-dark-on-surface-variant">{{ search ? `No batch matches “${search}”.` : 'No live batches.' }}</td></tr>
        </tbody>
      </table>
      </div>
    </section>

    <form class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-gold-border flex flex-col gap-gutter-md sticky top-gutter-lg" @submit.prevent="submit">
      <div class="flex flex-col"><span class="font-label text-label-sm text-warning uppercase">Emergency use</span><h2 class="font-headline text-headline-md uppercase">Stock adjust</h2></div>
      <p class="font-body text-body-sm text-dark-on-surface-variant">Sets a batch to the quantity you counted. Every adjustment needs a reason and is written to the audit trail.</p>
      <template v-if="selected">
        <p class="font-title text-title-md">{{ selected.ingredientName }} <span class="text-dark-on-surface-variant font-body text-body-sm">· {{ selected.batchCode }}</span></p>
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Counted quantity ({{ selected.unit }})</span>
          <input v-model.number="newQuantity" type="number" min="0" step="any" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums font-title text-title-md" />
        </label>
        <p class="font-label text-label-md tabular-nums" :class="delta === 0 ? 'text-dark-on-surface-variant' : delta > 0 ? 'text-success' : 'text-danger'">Change: {{ delta > 0 ? '+' : '' }}{{ delta }} {{ selected.unit }} (was {{ selected.remainingQuantity }})</p>
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Reason (required)</span>
          <input v-model="reason" maxlength="200" placeholder="e.g. Physical recount after spill" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" />
        </label>
        <button type="submit" :disabled="!canSubmit" class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg disabled:opacity-40">{{ busy ? 'Saving…' : 'Apply adjustment' }}</button>
      </template>
      <p v-else class="text-dark-on-surface-variant">Select a batch on the left.</p>
      <p v-if="toast" role="status" class="p-gutter-sm rounded-lg text-center font-label text-label-md" :class="toast.ok ? 'bg-success text-on-success' : 'bg-danger text-on-danger'">{{ toast.text }}</p>
    </form>
  </div>
</template>
