<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { api, ApiError } from '@/lib/api';
import { formatTHB } from '@/lib/format';
import type { AdminIngredient, AdminMenu, AdminRecipeLine } from '@/lib/types';
import MenuModal from './MenuModal.vue';

const menus = ref<AdminMenu[]>([]);
const ingredients = ref<AdminIngredient[]>([]);
const selectedId = ref('');
const draft = ref<AdminRecipeLine[]>([]);
const addId = ref('');
const modal = ref<{ menu: AdminMenu | null } | null>(null);
const toast = ref<{ ok: boolean; text: string } | null>(null);
const saving = ref(false);
const failedImg = ref(new Set<string>());
let toastTimer: number | undefined;

const selected = computed(() => menus.value.find((m) => m.id === selectedId.value) ?? null);
const dirty = computed(
  () =>
    JSON.stringify(draft.value.map((r) => [r.ingredientId, Number(r.quantityRequired)])) !==
    JSON.stringify((selected.value?.recipe ?? []).map((r) => [r.ingredientId, r.quantityRequired])),
);
const available = computed(() => ingredients.value.filter((i) => i.isActive && !draft.value.some((r) => r.ingredientId === i.id)));

const say = (ok: boolean, text: string) => {
  toast.value = { ok, text };
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.value = null), 4000);
};
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

watch(selected, (m) => (draft.value = m ? m.recipe.map((r) => ({ ...r })) : []), { immediate: true });

async function load() {
  try {
    const [m, i] = await Promise.all([api<{ menus: AdminMenu[] }>('/admin/menus'), api<{ ingredients: AdminIngredient[] }>('/admin/ingredients')]);
    menus.value = m.menus;
    ingredients.value = i.ingredients;
    if (!selectedId.value && m.menus.length) selectedId.value = m.menus[0].id;
  } catch (e) {
    say(false, msg(e));
  }
}

function replace(menu: AdminMenu) {
  const i = menus.value.findIndex((m) => m.id === menu.id);
  if (i >= 0) menus.value[i] = menu;
  else menus.value.push(menu);
}

async function toggleActive(m: AdminMenu) {
  try {
    replace((await api<{ menu: AdminMenu }>(`/admin/menus/${m.id}`, { method: 'PATCH', body: { isActive: !m.isActive } })).menu);
  } catch (e) {
    say(false, msg(e));
  }
}

function addIngredient() {
  const ing = ingredients.value.find((i) => i.id === addId.value);
  if (!ing) return;
  draft.value.push({ ingredientId: ing.id, ingredientName: ing.name, unit: ing.unit, shelfLifeDays: ing.defaultShelfLifeDays, quantityRequired: 1 });
  addId.value = '';
}

async function saveRecipe() {
  if (!selected.value) return;
  if (draft.value.some((r) => !(Number(r.quantityRequired) > 0))) return say(false, 'Every quantity must be greater than 0');
  saving.value = true;
  try {
    const items = draft.value.map((r) => ({ ingredientId: r.ingredientId, quantityRequired: Number(r.quantityRequired) }));
    replace((await api<{ menu: AdminMenu }>(`/admin/menus/${selected.value.id}/recipe`, { method: 'PUT', body: { items } })).menu);
    say(true, 'Recipe saved. New orders will deduct these amounts.');
  } catch (e) {
    say(false, msg(e));
  } finally {
    saving.value = false;
  }
}

function onModalSaved(menu: AdminMenu) {
  replace(menu);
  selectedId.value = menu.id;
  modal.value = null;
}

const summary = (m: AdminMenu) =>
  m.recipe.length ? m.recipe.map((r) => `${r.ingredientName} ${r.quantityRequired}${r.unit}`).join(', ') : 'No recipe: stock will not be deducted';
const pizzaCount = computed(() => menus.value.filter((m) => m.category === 'SIGNATURE_PIZZA').length);
const catLabel = { SIGNATURE_PIZZA: 'Pizza', DRINK: 'Drink', ADD_ON: 'Add-on' } as const;

onMounted(load);
</script>

<template>
  <div class="grid grid-cols-[3fr_2fr] gap-gutter-md items-start">
    <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="POS catalog">
      <div class="flex items-end justify-between">
        <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">POS catalog</span><h2 class="font-headline text-headline-md uppercase">Active pizzas &amp; BOM</h2></div>
        <span class="font-label text-label-sm text-dark-on-surface-variant">{{ pizzaCount }} signature pizzas</span>
      </div>
      <table class="w-full text-left">
        <thead><tr class="font-label text-label-sm text-dark-on-surface-variant uppercase border-b border-dark-outline-variant"><th class="pb-gutter-sm">Menu item</th><th class="pb-gutter-sm">Price</th><th class="pb-gutter-sm">Linked recipe</th><th class="pb-gutter-sm text-right">Active</th></tr></thead>
        <tbody>
          <tr v-for="m in menus" :key="m.id" class="border-b border-dark-outline-variant cursor-pointer transition-colors" :class="m.id === selectedId ? 'bg-dark-surface-container-high' : 'hover:bg-dark-surface-container'" tabindex="0" @click="selectedId = m.id" @keydown.enter="selectedId = m.id">
            <td class="py-gutter-sm pr-gutter-sm">
              <div class="flex items-center gap-gutter-sm">
                <img v-if="m.imageUrl && !failedImg.has(m.id)" :src="m.imageUrl" alt="" class="w-10 h-10 rounded-full object-cover" @error="failedImg.add(m.id)" />
                <span v-else class="w-10 h-10 rounded-full bg-dark-surface-container-high flex items-center justify-center shrink-0"><span class="material-symbols-outlined text-brand-yellow" aria-hidden="true">{{ m.category === 'DRINK' ? 'local_drink' : m.category === 'ADD_ON' ? 'water_drop' : 'local_pizza' }}</span></span>
                <div class="min-w-0"><div class="font-title text-title-md truncate" :class="m.id === selectedId ? 'text-brand-yellow' : ''">{{ m.name }}</div><div class="font-label text-label-sm text-dark-on-surface-variant">{{ catLabel[m.category] }}</div></div>
              </div>
            </td>
            <td class="py-gutter-sm pr-gutter-sm font-title text-title-md tabular-nums">{{ formatTHB(m.price) }}</td>
            <td class="py-gutter-sm pr-gutter-sm font-body text-body-sm text-dark-on-surface-variant max-w-[260px]">{{ summary(m) }}</td>
            <td class="py-gutter-sm text-right">
              <button type="button" role="switch" :aria-checked="m.isActive" :aria-label="`${m.name} active`" class="relative w-12 h-7 rounded-full transition-colors" :class="m.isActive ? 'bg-brand-yellow' : 'bg-dark-surface-container-highest'" @click.stop="toggleActive(m)">
                <span class="absolute top-1 w-5 h-5 rounded-full transition-all" :class="m.isActive ? 'left-6 bg-on-brand-yellow' : 'left-1 bg-dark-on-surface-variant'"></span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <aside class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-gold-border flex flex-col gap-gutter-md sticky top-gutter-lg" aria-label="Edit recipe">
      <template v-if="selected">
        <div class="flex items-start justify-between gap-gutter-sm">
          <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">BOM auto-deduction</span><h2 class="font-headline text-headline-md uppercase">Edit recipe</h2></div>
          <StatusBadge tone="yellow">Per 1 unit</StatusBadge>
        </div>
        <div class="flex items-center justify-between gap-gutter-sm">
          <p class="font-body text-body-sm text-dark-on-surface-variant">Selected: <span class="text-dark-on-surface">{{ selected.name }}</span> · {{ formatTHB(selected.price) }}</p>
          <button type="button" class="min-h-[36px] px-gutter-md rounded-full border border-dark-outline-variant hover:border-brand-yellow font-label text-label-sm" @click="modal = { menu: selected }">Edit details</button>
        </div>

        <ul class="flex flex-col gap-gutter-sm">
          <li v-for="(r, i) in draft" :key="r.ingredientId" class="p-gutter-sm rounded-lg bg-dark-surface-container border border-dark-outline-variant flex items-center justify-between gap-gutter-sm">
            <div class="min-w-0"><div class="font-title text-title-md truncate">{{ r.ingredientName }}</div><div class="font-body text-body-sm text-dark-on-surface-variant">Shelf-life {{ r.shelfLifeDays }}d</div></div>
            <div class="flex items-center gap-gutter-xs shrink-0">
              <input v-model.number="r.quantityRequired" type="number" min="0" step="any" :aria-label="`${r.ingredientName} quantity`" class="w-20 min-h-[40px] text-right px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums text-brand-yellow font-title" />
              <span class="w-8 font-body text-body-sm text-dark-on-surface-variant">{{ r.unit }}</span>
              <button type="button" :aria-label="`Remove ${r.ingredientName}`" class="w-9 h-9 rounded-full flex items-center justify-center text-dark-on-surface-variant hover:text-danger" @click="draft.splice(i, 1)"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
            </div>
          </li>
          <li v-if="!draft.length" class="text-dark-on-surface-variant font-body text-body-sm">No ingredients mapped: ordering this item will not deduct any stock.</li>
        </ul>

        <div class="flex gap-gutter-sm">
          <select v-model="addId" aria-label="Ingredient to add" class="flex-1 min-h-[44px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none">
            <option value="">Map another ingredient…</option>
            <option v-for="i in available" :key="i.id" :value="i.id">{{ i.name }} ({{ i.unit }})</option>
          </select>
          <button type="button" :disabled="!addId" class="min-h-[44px] px-gutter-md rounded-full border border-dark-outline-variant font-label text-label-md disabled:opacity-40" @click="addIngredient">Add</button>
        </div>

        <button type="button" :disabled="!dirty || saving" class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg disabled:opacity-40 flex items-center justify-center gap-gutter-xs" @click="saveRecipe">
          <span class="material-symbols-outlined" aria-hidden="true">save</span>{{ saving ? 'Saving…' : dirty ? 'Save changes' : 'No changes' }}
        </button>
        <p v-if="toast" role="status" class="p-gutter-sm rounded-lg text-center font-label text-label-md" :class="toast.ok ? 'bg-success text-on-success' : 'bg-danger text-on-danger'">{{ toast.text }}</p>
      </template>
      <p v-else class="text-dark-on-surface-variant">Select a menu item.</p>
      <button type="button" class="min-h-[44px] rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md flex items-center justify-center gap-gutter-xs" @click="modal = { menu: null }"><span class="material-symbols-outlined" aria-hidden="true">add</span> Add Menu Item</button>
    </aside>

    <MenuModal v-if="modal" :menu="modal.menu" @close="modal = null" @saved="onModalSaved" />
  </div>
</template>
