<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import { INGREDIENT_TYPES, TYPE_HINT, TYPE_LABEL, tracksExpiry } from '@/lib/types';
import type { AdminIngredient, IngredientType } from '@/lib/types';
import SearchBox from '@/components/SearchBox.vue';
import { matchesQuery } from '@/lib/search';

const rows = ref<AdminIngredient[]>([]);
const original = ref<Record<string, string>>({});
const error = ref('');
const ok = ref('');
const busy = ref<string | null>(null);
const filter = ref<IngredientType | 'ALL'>('ALL');
const search = ref('');
const fresh = reactive({ name: '', type: 'RAW' as IngredientType, unit: 'g', minStockThreshold: 0, defaultShelfLifeDays: 3, alertBeforeExpiryDays: 1 });

const key = (r: AdminIngredient) => JSON.stringify([r.type, r.unit, r.minStockThreshold, r.defaultShelfLifeDays, r.alertBeforeExpiryDays, r.isActive]);
const dirty = (r: AdminIngredient) => original.value[r.id] !== key(r);
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

// Grouped by kind (Raw, Prep, Resale, Supplies) then by name, so the "All" view reads like the shelves do.
const typeOrder = (t: IngredientType) => INGREDIENT_TYPES.indexOf(t);
const visible = computed(() =>
  rows.value
    .filter((r) => (filter.value === 'ALL' || r.type === filter.value) && matchesQuery(search.value, r.name, TYPE_LABEL[r.type], r.unit))
    .sort((a, b) => typeOrder(a.type) - typeOrder(b.type) || a.name.localeCompare(b.name)),
);
const countOf = (t: IngredientType | 'ALL') => (t === 'ALL' ? rows.value.length : rows.value.filter((r) => r.type === t).length);

function pickFilter(t: IngredientType | 'ALL') {
  filter.value = t;
  if (t !== 'ALL') {
    fresh.type = t; // adding while looking at a tab adds to that tab
    onTypeChange(fresh);
  }
}
/** Supplies have no shelf life; give new ones a neutral default so the form stays valid. */
function onTypeChange(f: { type: IngredientType; defaultShelfLifeDays: number; alertBeforeExpiryDays: number; unit: string }) {
  if (!tracksExpiry(f.type)) {
    f.defaultShelfLifeDays = 3650;
    f.alertBeforeExpiryDays = 0;
    if (f.unit === 'g') f.unit = 'pcs';
  }
}

function setRows(list: AdminIngredient[]) {
  rows.value = list;
  original.value = Object.fromEntries(list.map((r) => [r.id, key(r)]));
}
async function load() {
  try {
    setRows((await api<{ ingredients: AdminIngredient[] }>('/admin/ingredients')).ingredients);
  } catch (e) {
    error.value = msg(e);
  }
}
async function save(r: AdminIngredient) {
  busy.value = r.id;
  error.value = '';
  ok.value = '';
  try {
    const { ingredient } = await api<{ ingredient: AdminIngredient }>(`/admin/ingredients/${r.id}`, {
      method: 'PATCH',
      body: {
        type: r.type,
        unit: r.unit,
        minStockThreshold: Number(r.minStockThreshold),
        defaultShelfLifeDays: Number(r.defaultShelfLifeDays),
        alertBeforeExpiryDays: Number(r.alertBeforeExpiryDays),
        isActive: r.isActive,
      },
    });
    Object.assign(r, ingredient);
    original.value[r.id] = key(r);
    ok.value = `${r.name} saved`;
  } catch (e) {
    error.value = msg(e);
    await load(); // drop the rejected edit (e.g. a type the recipes do not allow)
  } finally {
    busy.value = null;
  }
}
async function remove(r: AdminIngredient) {
  if (!window.confirm(`Delete ingredient "${r.name}"?\n\nThis cannot be undone. Ingredients used in a recipe or with stock history cannot be deleted; untick Active for those.`)) return;
  busy.value = r.id;
  error.value = '';
  ok.value = '';
  try {
    await api(`/admin/ingredients/${r.id}`, { method: 'DELETE' });
    rows.value = rows.value.filter((x) => x.id !== r.id);
    delete original.value[r.id];
    ok.value = `${r.name} deleted`;
  } catch (e) {
    error.value = msg(e);
  } finally {
    busy.value = null;
  }
}
async function create() {
  error.value = '';
  ok.value = '';
  try {
    await api('/admin/ingredients', { body: { ...fresh, minStockThreshold: Number(fresh.minStockThreshold) } });
    fresh.name = '';
    ok.value = 'Ingredient added';
    await load();
  } catch (e) {
    error.value = msg(e);
  }
}
const num = 'w-24 min-h-[40px] text-right px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums disabled:opacity-30';
const sel = 'min-h-[40px] px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none';
onMounted(load);
</script>

<template>
  <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="Stock items and shelf life">
    <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Ingredient master</span><h2 class="font-headline text-headline-md uppercase">Stock items &amp; shelf-life</h2></div>

    <SearchBox v-model="search" placeholder="Search ingredients (name, kind, unit)…" label="Search ingredients" />

    <!-- Kind filter: Raw / Prep / Resale / Supplies -->
    <div class="flex flex-col gap-gutter-xs">
      <div class="flex flex-wrap gap-gutter-sm" role="tablist" aria-label="Kind of stock item">
        <button
          v-for="t in (['ALL', ...INGREDIENT_TYPES] as const)"
          :key="t"
          type="button"
          role="tab"
          :aria-selected="filter === t"
          class="min-h-[40px] px-gutter-md rounded-full font-label text-label-md transition-colors flex items-center gap-gutter-xs"
          :class="filter === t ? 'bg-brand-yellow text-on-brand-yellow' : 'bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow'"
          @click="pickFilter(t)"
        >
          {{ t === 'ALL' ? 'All' : TYPE_LABEL[t] }}
          <span class="tabular-nums opacity-70">{{ countOf(t) }}</span>
        </button>
      </div>
      <p class="font-body text-body-sm text-dark-on-surface-variant">{{ filter === 'ALL' ? 'Raw = bought ingredients · Prep = made in-house · Resale = sold as-is · Supplies = consumables, no expiry' : TYPE_HINT[filter] }}</p>
    </div>

    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>
    <p v-if="ok" role="status" class="p-gutter-sm rounded-lg bg-success text-on-success font-label text-label-md">{{ ok }}</p>
    <table class="w-full text-left">
      <thead><tr class="font-label text-label-sm text-dark-on-surface-variant uppercase border-b border-dark-outline-variant"><th class="pb-gutter-sm">Item</th><th class="pb-gutter-sm">Kind</th><th class="pb-gutter-sm">Unit</th><th class="pb-gutter-sm text-right">Low-stock threshold</th><th class="pb-gutter-sm text-right">Default shelf-life (days)</th><th class="pb-gutter-sm text-right">Alert before expiry (days)</th><th class="pb-gutter-sm text-center">Active</th><th class="pb-gutter-sm"></th></tr></thead>
      <tbody>
        <tr v-for="r in visible" :key="r.id" class="border-b border-dark-outline-variant">
          <td class="py-gutter-sm pr-gutter-sm font-title text-title-md">{{ r.name }}</td>
          <td class="py-gutter-sm pr-gutter-sm"><select v-model="r.type" :aria-label="`${r.name} kind`" :class="sel"><option v-for="t in INGREDIENT_TYPES" :key="t" :value="t">{{ TYPE_LABEL[t] }}</option></select></td>
          <td class="py-gutter-sm pr-gutter-sm"><input v-model="r.unit" maxlength="20" :aria-label="`${r.name} unit`" class="w-20 min-h-[40px] px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" /></td>
          <td class="py-gutter-sm pr-gutter-sm text-right"><input v-model.number="r.minStockThreshold" type="number" min="0" step="any" :aria-label="`${r.name} threshold`" :class="num" /></td>
          <td class="py-gutter-sm pr-gutter-sm text-right"><input v-model.number="r.defaultShelfLifeDays" type="number" min="1" step="1" :disabled="!tracksExpiry(r.type)" :title="tracksExpiry(r.type) ? '' : 'Supplies do not expire'" :aria-label="`${r.name} shelf life`" :class="num" /></td>
          <td class="py-gutter-sm pr-gutter-sm text-right"><input v-model.number="r.alertBeforeExpiryDays" type="number" min="0" step="1" :disabled="!tracksExpiry(r.type)" :title="tracksExpiry(r.type) ? '' : 'Supplies do not expire'" :aria-label="`${r.name} alert days`" :class="num" /></td>
          <td class="py-gutter-sm text-center"><input v-model="r.isActive" type="checkbox" :aria-label="`${r.name} active`" class="w-5 h-5 accent-[#FFD000]" /></td>
          <td class="py-gutter-sm text-right whitespace-nowrap">
            <button type="button" :disabled="!dirty(r) || busy === r.id" class="min-h-[40px] px-gutter-md rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-sm disabled:opacity-30" @click="save(r)">Save</button>
            <button type="button" :disabled="busy === r.id" :aria-label="`Delete ${r.name}`" title="Delete" class="ml-gutter-xs w-10 h-10 rounded-full inline-flex items-center justify-center align-middle text-dark-on-surface-variant hover:text-danger hover:bg-dark-surface-container-highest disabled:opacity-40" @click="remove(r)"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
          </td>
        </tr>
        <tr v-if="!visible.length"><td colspan="8" class="py-gutter-lg text-center text-dark-on-surface-variant">{{ search ? `No ingredient matches “${search}”${filter === 'ALL' ? '' : ' in this group'}.` : 'Nothing in this group yet. Add one below.' }}</td></tr>
      </tbody>
    </table>

    <form class="flex flex-wrap items-end gap-gutter-sm pt-gutter-md border-t border-dark-outline-variant" @submit.prevent="create">
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">New item</span><input v-model="fresh.name" required maxlength="80" placeholder="Name" class="min-h-[40px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Kind</span><select v-model="fresh.type" :class="sel" @change="onTypeChange(fresh)"><option v-for="t in INGREDIENT_TYPES" :key="t" :value="t">{{ TYPE_LABEL[t] }}</option></select></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Unit</span><input v-model="fresh.unit" required maxlength="20" class="w-20 min-h-[40px] px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Low-stock</span><input v-model.number="fresh.minStockThreshold" type="number" min="0" step="any" :class="num" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Shelf-life d</span><input v-model.number="fresh.defaultShelfLifeDays" type="number" min="1" :disabled="!tracksExpiry(fresh.type)" :class="num" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Alert d</span><input v-model.number="fresh.alertBeforeExpiryDays" type="number" min="0" :disabled="!tracksExpiry(fresh.type)" :class="num" /></label>
      <button type="submit" class="min-h-[40px] px-gutter-lg rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md">Add item</button>
    </form>
  </section>
</template>
