<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import LiffShell from '@/components/liff/LiffShell.vue';
import { api, ApiError } from '@/lib/api';
import { INGREDIENT_TYPES, TYPE_LABEL, tracksExpiry } from '@/lib/types';
import type { ExpiringBatch, Ingredient, IngredientType } from '@/lib/types';

type Mode = 'IN' | 'OUT';
const WASTE_REASONS = [
  { key: 'EXPIRED', label: 'Expired (หมดอายุ)' },
  { key: 'SPOILED', label: 'Spoiled (เสีย)' },
  { key: 'DROPPED', label: 'Dropped / Spilled (ตก/หก)' },
  { key: 'STAFF_MEAL', label: 'Staff meal (พนักงานกิน)' },
  { key: 'OTHER', label: 'Other (อื่น ๆ)' },
];

const mode = ref<Mode>('IN');
const ingredients = ref<Ingredient[]>([]);
const expiring = ref<ExpiringBatch[]>([]);
const search = ref('');
const selectedId = ref('');
const quantity = ref<number>(1);
const expiryDate = ref('');
const reason = ref('EXPIRED');
const note = ref('');
const submitting = ref(false);
const toast = ref<{ ok: boolean; text: string } | null>(null);
let toastTimer: number | undefined;

const selected = computed(() => ingredients.value.find((i) => i.id === selectedId.value) ?? null);
const typeFilter = ref<IngredientType | 'ALL'>('ALL');
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  const order = (t: IngredientType) => INGREDIENT_TYPES.indexOf(t);
  return ingredients.value
    .filter((i) => (typeFilter.value === 'ALL' || i.type === typeFilter.value) && (!q || i.name.toLowerCase().includes(q)))
    .sort((a, b) => order(a.type) - order(b.type) || a.name.localeCompare(b.name));
});
// Supplies (sponges, bin bags, boxes) never expire, so receiving them needs no expiry date.
const needsExpiry = computed(() => !selected.value || tracksExpiry(selected.value.type));
// Big units (g/ml) step by 50 so the stepper is usable with a thumb.
const step = computed(() => (selected.value && ['g', 'ml'].includes(selected.value.unit) ? 50 : 1));

function bangkokDatePlus(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d); // YYYY-MM-DD
}
const todayStr = bangkokDatePlus(0);

watch(selected, (i) => {
  if (!i) return;
  quantity.value = step.value;
  expiryDate.value = tracksExpiry(i.type) ? bangkokDatePlus(i.defaultShelfLifeDays) : ''; // default from the ingredient's shelf life
});

function bump(dir: 1 | -1) {
  quantity.value = Math.max(0, Math.round((Number(quantity.value) + dir * step.value) * 100) / 100);
}

function showToast(ok: boolean, text: string) {
  toast.value = { ok, text };
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.value = null), 4000);
}
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

async function load() {
  try {
    const [i, e] = await Promise.all([
      api<{ ingredients: Ingredient[] }>('/stock/ingredients'),
      api<{ batches: ExpiringBatch[] }>('/stock/expiring'),
    ]);
    ingredients.value = i.ingredients;
    expiring.value = e.batches;
  } catch (e) {
    showToast(false, message(e));
  }
}

const canSubmit = computed(
  () => !!selected.value && Number(quantity.value) > 0 && (mode.value === 'OUT' || !needsExpiry.value || !!expiryDate.value) && !submitting.value,
);

async function submit() {
  if (!selected.value || !canSubmit.value) return;
  submitting.value = true;
  try {
    if (mode.value === 'IN') {
      await api('/stock/in', { body: { ingredientId: selected.value.id, quantity: Number(quantity.value), ...(needsExpiry.value ? { expiryDate: expiryDate.value } : {}) } });
      showToast(true, `Received ${quantity.value} ${selected.value.unit} of ${selected.value.name}`);
    } else {
      await api('/stock/out', {
        body: { ingredientId: selected.value.id, quantity: Number(quantity.value), reason: reason.value, note: note.value || undefined },
      });
      showToast(true, `Logged ${quantity.value} ${selected.value.unit} out`);
    }
    note.value = '';
    await load();
  } catch (e) {
    showToast(false, message(e));
  } finally {
    submitting.value = false;
  }
}

function dayLabel(b: ExpiringBatch) {
  if (b.expired) return 'EXPIRED';
  if (b.daysLeft <= 0) return 'TODAY';
  return `${b.daysLeft} DAY${b.daysLeft === 1 ? '' : 'S'} LEFT`;
}
const expText = (b: ExpiringBatch) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' }).format(new Date(b.expiresAt));

onMounted(load);
</script>

<template>
  <LiffShell>
    <!-- Segmented toggle -->
    <div class="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded-full bg-dark-surface-container border border-dark-outline-variant" role="tablist">
      <button type="button" role="tab" :aria-selected="mode === 'IN'" class="min-h-[48px] rounded-full font-label text-label-lg transition-colors" :class="mode === 'IN' ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant'" @click="mode = 'IN'">
        Stock-In <span class="text-label-sm opacity-80">(รับของเข้า)</span>
      </button>
      <button type="button" role="tab" :aria-selected="mode === 'OUT'" class="min-h-[48px] rounded-full font-label text-label-lg transition-colors" :class="mode === 'OUT' ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant'" @click="mode = 'OUT'">
        Waste / Out <span class="text-label-sm opacity-80">(เบิก/ทิ้ง)</span>
      </button>
    </div>

    <form class="p-gutter-md rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-md" @submit.prevent="submit">
      <!-- Ingredient search + pick -->
      <div class="flex flex-col gap-gutter-xs">
        <label for="ing-search" class="font-label text-label-sm text-dark-on-surface-variant uppercase">Item</label>
        <div class="flex gap-gutter-xs overflow-x-auto pb-gutter-xs" role="tablist" aria-label="Kind of item">
          <button
            v-for="t in (['ALL', ...INGREDIENT_TYPES] as const)"
            :key="t"
            type="button"
            role="tab"
            :aria-selected="typeFilter === t"
            class="min-h-[48px] px-gutter-md shrink-0 rounded-full font-label text-label-md transition-colors"
            :class="typeFilter === t ? 'bg-brand-yellow text-on-brand-yellow' : 'bg-dark-surface border border-dark-outline-variant text-dark-on-surface-variant'"
            @click="typeFilter = t"
          >
            {{ t === 'ALL' ? 'All' : TYPE_LABEL[t] }}
          </button>
        </div>
        <div class="relative">
          <span class="material-symbols-outlined absolute left-gutter-md top-1/2 -translate-y-1/2 text-dark-on-surface-variant" aria-hidden="true">search</span>
          <input id="ing-search" v-model="search" type="search" placeholder="Search item…" autocomplete="off" class="w-full min-h-[48px] pl-12 pr-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" />
        </div>
        <ul class="max-h-44 overflow-y-auto flex flex-col gap-gutter-xs" role="listbox" aria-label="Items">
          <li v-for="i in filtered" :key="i.id">
            <button
              type="button"
              role="option"
              :aria-selected="selectedId === i.id"
              class="w-full min-h-[48px] px-gutter-md rounded-lg border flex items-center justify-between gap-gutter-sm text-left transition-colors"
              :class="selectedId === i.id ? 'border-brand-yellow bg-dark-surface-container-high' : 'border-dark-outline-variant bg-dark-surface'"
              @click="selectedId = i.id"
            >
              <span class="min-w-0 flex flex-col">
                <span class="font-title text-title-md truncate">{{ i.name }}</span>
                <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ TYPE_LABEL[i.type] }}</span>
              </span>
              <span class="font-body text-body-sm text-dark-on-surface-variant tabular-nums shrink-0">{{ i.onHand }} {{ i.unit }}</span>
            </button>
          </li>
          <li v-if="!filtered.length" class="text-dark-on-surface-variant font-body text-body-sm px-gutter-sm">No item matches.</li>
        </ul>
      </div>

      <div class="grid gap-gutter-md" :class="mode === 'IN' && needsExpiry ? 'grid-cols-2' : 'grid-cols-1'">
        <div class="flex flex-col gap-gutter-xs">
          <label for="qty" class="font-label text-label-sm text-dark-on-surface-variant uppercase">Quantity <span v-if="selected">({{ selected.unit }})</span></label>
          <div class="flex items-center gap-gutter-xs">
            <button type="button" aria-label="Decrease" class="w-12 h-12 shrink-0 rounded-full bg-dark-surface-container-high border border-dark-outline-variant flex items-center justify-center" @click="bump(-1)">
              <span class="material-symbols-outlined" aria-hidden="true">remove</span>
            </button>
            <input id="qty" v-model.number="quantity" type="number" min="0" step="any" inputmode="decimal" class="w-full min-w-0 min-h-[48px] text-center rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums font-title text-title-md" />
            <button type="button" aria-label="Increase" class="w-12 h-12 shrink-0 rounded-full bg-dark-surface-container-high border border-dark-outline-variant flex items-center justify-center" @click="bump(1)">
              <span class="material-symbols-outlined" aria-hidden="true">add</span>
            </button>
          </div>
        </div>

        <div v-if="mode === 'IN' && needsExpiry" class="flex flex-col gap-gutter-xs">
          <label for="exp" class="font-label text-label-sm text-dark-on-surface-variant uppercase">Expiry date</label>
          <input id="exp" v-model="expiryDate" type="date" :min="todayStr" required class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums [color-scheme:dark]" />
        </div>
      </div>

      <p v-if="mode === 'IN' && selected && !needsExpiry" class="font-body text-body-sm text-dark-on-surface-variant">{{ selected.name }} is a supply item: no expiry date needed.</p>

      <template v-if="mode === 'OUT'">
        <div class="flex flex-col gap-gutter-xs">
          <label for="reason" class="font-label text-label-sm text-dark-on-surface-variant uppercase">Reason</label>
          <select id="reason" v-model="reason" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none">
            <option v-for="r in WASTE_REASONS" :key="r.key" :value="r.key">{{ r.label }}</option>
          </select>
        </div>
        <input v-model="note" maxlength="200" placeholder="Note (optional)" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" />
      </template>

      <button type="submit" :disabled="!canSubmit" class="w-full min-h-[56px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition disabled:opacity-40 flex items-center justify-center gap-gutter-sm">
        <span class="material-symbols-outlined" aria-hidden="true">{{ mode === 'IN' ? 'inventory' : 'delete_sweep' }}</span>
        {{ submitting ? 'Saving…' : mode === 'IN' ? 'Submit Stock Log' : 'Log Waste / Out' }}
      </button>

      <p v-if="toast" role="status" class="p-gutter-sm rounded-lg text-center font-label text-label-md" :class="toast.ok ? 'bg-success text-on-success' : 'bg-danger text-on-danger'">{{ toast.text }}</p>
    </form>

    <!-- Expiring within 2 days -->
    <section aria-label="Expiring within 2 days" class="flex flex-col gap-gutter-sm">
      <div class="flex items-center justify-between">
        <span class="font-label text-label-sm text-brand-yellow uppercase">Expiring within 2 days</span>
        <span class="font-label text-label-sm text-dark-on-surface-variant tabular-nums">{{ expiring.length }} item{{ expiring.length === 1 ? '' : 's' }}</span>
      </div>
      <p v-if="!expiring.length" class="text-dark-on-surface-variant font-body text-body-md">Nothing is about to expire.</p>
      <article
        v-for="b in expiring"
        :key="b.id"
        class="p-gutter-md rounded-xl bg-dark-surface-container border border-dark-outline-variant border-l-4 flex items-center justify-between gap-gutter-sm"
        :class="b.expired || b.daysLeft <= 0 ? 'border-l-danger' : 'border-l-warning'"
      >
        <div class="min-w-0">
          <h3 class="font-title text-title-md truncate">{{ b.ingredientName }}</h3>
          <p class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">{{ b.remainingQuantity }} {{ b.unit }} · Exp {{ expText(b) }}</p>
        </div>
        <span class="px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm whitespace-nowrap" :class="b.expired || b.daysLeft <= 0 ? 'bg-danger text-on-danger' : 'bg-warning text-on-warning'">{{ dayLabel(b) }}</span>
      </article>
    </section>
  </LiffShell>
</template>
