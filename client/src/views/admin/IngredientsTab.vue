<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import type { AdminIngredient } from '@/lib/types';

const rows = ref<AdminIngredient[]>([]);
const original = ref<Record<string, string>>({});
const error = ref('');
const ok = ref('');
const busy = ref<string | null>(null);
const fresh = reactive({ name: '', unit: 'g', minStockThreshold: 0, defaultShelfLifeDays: 3, alertBeforeExpiryDays: 1 });

const key = (r: AdminIngredient) => JSON.stringify([r.unit, r.minStockThreshold, r.defaultShelfLifeDays, r.alertBeforeExpiryDays, r.isActive]);
const dirty = (r: AdminIngredient) => original.value[r.id] !== key(r);
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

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
const num = 'w-24 min-h-[40px] text-right px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums';
onMounted(load);
</script>

<template>
  <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="Ingredients and shelf life">
    <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Ingredient master</span><h2 class="font-headline text-headline-md uppercase">Ingredients &amp; shelf-life</h2></div>
    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>
    <p v-if="ok" role="status" class="p-gutter-sm rounded-lg bg-success text-on-success font-label text-label-md">{{ ok }}</p>
    <table class="w-full text-left">
      <thead><tr class="font-label text-label-sm text-dark-on-surface-variant uppercase border-b border-dark-outline-variant"><th class="pb-gutter-sm">Ingredient</th><th class="pb-gutter-sm">Unit</th><th class="pb-gutter-sm text-right">Low-stock threshold</th><th class="pb-gutter-sm text-right">Default shelf-life (days)</th><th class="pb-gutter-sm text-right">Alert before expiry (days)</th><th class="pb-gutter-sm text-center">Active</th><th class="pb-gutter-sm"></th></tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id" class="border-b border-dark-outline-variant">
          <td class="py-gutter-sm pr-gutter-sm font-title text-title-md">{{ r.name }}</td>
          <td class="py-gutter-sm pr-gutter-sm"><input v-model="r.unit" maxlength="20" :aria-label="`${r.name} unit`" class="w-20 min-h-[40px] px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" /></td>
          <td class="py-gutter-sm pr-gutter-sm text-right"><input v-model.number="r.minStockThreshold" type="number" min="0" step="any" :aria-label="`${r.name} threshold`" :class="num" /></td>
          <td class="py-gutter-sm pr-gutter-sm text-right"><input v-model.number="r.defaultShelfLifeDays" type="number" min="1" step="1" :aria-label="`${r.name} shelf life`" :class="num" /></td>
          <td class="py-gutter-sm pr-gutter-sm text-right"><input v-model.number="r.alertBeforeExpiryDays" type="number" min="0" step="1" :aria-label="`${r.name} alert days`" :class="num" /></td>
          <td class="py-gutter-sm text-center"><input v-model="r.isActive" type="checkbox" :aria-label="`${r.name} active`" class="w-5 h-5 accent-[#FFD000]" /></td>
          <td class="py-gutter-sm text-right whitespace-nowrap">
            <button type="button" :disabled="!dirty(r) || busy === r.id" class="min-h-[40px] px-gutter-md rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-sm disabled:opacity-30" @click="save(r)">Save</button>
            <button type="button" :disabled="busy === r.id" :aria-label="`Delete ${r.name}`" title="Delete" class="ml-gutter-xs w-10 h-10 rounded-full inline-flex items-center justify-center align-middle text-dark-on-surface-variant hover:text-danger hover:bg-dark-surface-container-highest disabled:opacity-40" @click="remove(r)"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
          </td>
        </tr>
      </tbody>
    </table>

    <form class="flex flex-wrap items-end gap-gutter-sm pt-gutter-md border-t border-dark-outline-variant" @submit.prevent="create">
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">New ingredient</span><input v-model="fresh.name" required maxlength="80" placeholder="Name" class="min-h-[40px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Unit</span><input v-model="fresh.unit" required maxlength="20" class="w-20 min-h-[40px] px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Low-stock</span><input v-model.number="fresh.minStockThreshold" type="number" min="0" step="any" :class="num" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Shelf-life d</span><input v-model.number="fresh.defaultShelfLifeDays" type="number" min="1" :class="num" /></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Alert d</span><input v-model.number="fresh.alertBeforeExpiryDays" type="number" min="0" :class="num" /></label>
      <button type="submit" class="min-h-[40px] px-gutter-lg rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md">Add ingredient</button>
    </form>
  </section>
</template>
