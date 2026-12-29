<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { api, ApiError } from '@/lib/api';
import { formatTHB } from '@/lib/format';
import { HALF_HALF_SIZES, PIZZA_SIZES, SIZE_LABEL, TYPE_LABEL, tracksExpiry } from '@/lib/types';
import type { AdminIngredient, AdminMenu, AdminRecipeLine, MenuCategory, PizzaSize } from '@/lib/types';
import MenuModal from './MenuModal.vue';
import SearchBox from '@/components/SearchBox.vue';
import { matchesQuery } from '@/lib/search';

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
// Supplies (sponges, bin bags, boxes) are adjusted by hand and never part of a recipe; the API refuses them too.
const available = computed(() => ingredients.value.filter((i) => i.isActive && tracksExpiry(i.type) && !draft.value.some((r) => r.ingredientId === i.id)));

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

// "Send to kitchen" is a tick box in the right-hand panel (not part of the Edit dialog): off = counter-only item (water, cans).
async function toggleKitchen(m: AdminMenu, e?: Event) {
  try {
    replace((await api<{ menu: AdminMenu }>(`/admin/menus/${m.id}`, { method: 'PATCH', body: { needsKitchen: !m.needsKitchen } })).menu);
    say(true, m.needsKitchen ? `${m.name}: now counter-only, the kitchen will not see it` : `${m.name}: now sent to the kitchen`);
  } catch (err) {
    // Put the tick back where it was: the save failed.
    if (e?.target instanceof HTMLInputElement) e.target.checked = m.needsKitchen;
    say(false, msg(err));
  }
}

async function toggleActive(m: AdminMenu) {
  try {
    replace((await api<{ menu: AdminMenu }>(`/admin/menus/${m.id}`, { method: 'PATCH', body: { isActive: !m.isActive } })).menu);
  } catch (e) {
    say(false, msg(e));
  }
}

const deleting = ref<string | null>(null);
async function removeMenu(m: AdminMenu) {
  if (!window.confirm(`Delete "${m.name}" and its recipe?\n\nThis cannot be undone. Items that have been ordered before cannot be deleted; turn off Active for those.`)) return;
  deleting.value = m.id;
  try {
    await api(`/admin/menus/${m.id}`, { method: 'DELETE' });
    menus.value = menus.value.filter((x) => x.id !== m.id);
    if (selectedId.value === m.id) selectedId.value = menus.value[0]?.id ?? '';
    say(true, `"${m.name}" deleted`);
  } catch (e) {
    say(false, msg(e));
  } finally {
    deleting.value = null;
  }
}

// ---- sizes & prices (Small tray / Medium tray / Slice; Half & Half is trays only) ----
interface SizeDraft { enabled: boolean; price: number; portionFactor: number }
type SizeDrafts = Record<PizzaSize, SizeDraft>;
const DEFAULT_PORTION: Record<PizzaSize, number> = { SMALL: 0.6, MEDIUM: 1, SLICE: 0.125 };
const SHORT: Record<PizzaSize, string> = { SMALL: 'S', MEDIUM: 'M', SLICE: 'Slice' };
// Suggested starting prices when a size is first switched on: ~70% for Small, ~30% for Slice (rounded to 10).
const suggest = (size: PizzaSize, base: number) =>
  size === 'MEDIUM' ? base : Math.round((base * (size === 'SMALL' ? 0.7 : 0.3)) / 10) * 10;

function toSizeDrafts(m: AdminMenu | null): SizeDrafts {
  const out = {} as SizeDrafts;
  for (const size of PIZZA_SIZES) {
    const row = m?.sizes.find((s) => s.size === size);
    out[size] = { enabled: row?.isActive ?? false, price: row?.price ?? suggest(size, m?.price ?? 0), portionFactor: row?.portionFactor ?? DEFAULT_PORTION[size] };
  }
  return out;
}
const sizeDraft = ref<SizeDrafts>(toSizeDrafts(null));
const sizeSaving = ref(false);
watch(selected, (m) => (sizeDraft.value = toSizeDrafts(m)), { immediate: true });

const allowedSizes = computed(() => (selected.value?.isHalfHalf ? HALF_HALF_SIZES : PIZZA_SIZES));
const sizesDirty = computed(
  () => JSON.stringify(PIZZA_SIZES.map((z) => [sizeDraft.value[z].enabled, Number(sizeDraft.value[z].price), Number(sizeDraft.value[z].portionFactor)])) !==
    JSON.stringify(PIZZA_SIZES.map((z) => { const d = toSizeDrafts(selected.value)[z]; return [d.enabled, d.price, d.portionFactor]; })),
);

async function saveSizes() {
  const m = selected.value;
  if (!m) return;
  const rows = allowedSizes.value
    // Keep disabled rows that already exist so their price/portion survive switching a size off and on again.
    .filter((z) => sizeDraft.value[z].enabled || m.sizes.some((s) => s.size === z))
    .map((z) => ({ size: z, price: Number(sizeDraft.value[z].price), portionFactor: Number(sizeDraft.value[z].portionFactor), isActive: sizeDraft.value[z].enabled }));
  if (rows.some((r) => !Number.isFinite(r.price) || r.price < 0)) return say(false, 'Every price must be 0 or more');
  if (rows.some((r) => !(r.portionFactor > 0))) return say(false, 'Every portion must be greater than 0');
  sizeSaving.value = true;
  try {
    replace((await api<{ menu: AdminMenu }>(`/admin/menus/${m.id}/sizes`, { method: 'PUT', body: { sizes: rows } })).menu);
    say(true, 'Sizes saved. They apply to new orders.');
  } catch (e) {
    say(false, msg(e));
  } finally {
    sizeSaving.value = false;
  }
}

const priceText = (m: AdminMenu) => {
  const active = m.sizes.filter((s) => s.isActive);
  return active.length ? active.map((s) => `${SHORT[s.size]} ${s.price}`).join(' · ') : formatTHB(m.price);
};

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
  if (category.value !== 'ALL' && category.value !== menu.category) category.value = menu.category; // never hide what was just saved
  modal.value = null;
}

const summary = (m: AdminMenu) =>
  m.isHalfHalf
    ? 'Uses the recipes of the two flavours picked (half each)'
    : m.recipe.length ? m.recipe.map((r) => `${r.ingredientName} ${r.quantityRequired}${r.unit}`).join(', ') : 'No recipe: stock will not be deducted';
const search = ref('');
// Category buttons above the list; they work together with the search. The item open on the right stays open.
const CATEGORIES = ['ALL', 'SIGNATURE_PIZZA', 'DRINK', 'ADD_ON'] as const;
const category = ref<MenuCategory | 'ALL'>('ALL');
const countOf = (c: MenuCategory | 'ALL') => (c === 'ALL' ? menus.value.length : menus.value.filter((m) => m.category === c).length);
const shownMenus = computed(() => menus.value.filter((m) => (category.value === 'ALL' || m.category === category.value) && matchesQuery(search.value, m.name, catLabel[m.category], m.isHalfHalf ? 'half & half' : '', m.needsKitchen || m.category === 'ADD_ON' ? '' : 'counter only no kitchen', m.description)));
const pizzaCount = computed(() => menus.value.filter((m) => m.category === 'SIGNATURE_PIZZA').length);
const catLabel = { SIGNATURE_PIZZA: 'Pizza', DRINK: 'Drink', ADD_ON: 'Add-on' } as const;

onMounted(load);
</script>

<template>
  <div class="flex flex-col gap-gutter-md">
    <div class="grid grid-cols-[3fr_2fr] gap-gutter-md items-start">
    <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="POS catalog">
      <div class="flex items-center justify-between gap-gutter-md">
        <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">POS catalog</span><h2 class="font-headline text-headline-md uppercase">Active pizzas &amp; BOM</h2><span class="font-label text-label-sm text-dark-on-surface-variant">{{ search || category !== 'ALL' ? `${shownMenus.length} of ${menus.length}` : menus.length }} menu items · {{ pizzaCount }} signature pizzas</span></div>
      </div>
      <SearchBox v-model="search" placeholder="Search menu items (name, Pizza / Drink / Add-on)…" label="Search menu items" />
      <div class="flex flex-wrap gap-gutter-sm" role="group" aria-label="Show category">
        <button
          v-for="c in CATEGORIES"
          :key="c"
          type="button"
          :aria-pressed="category === c"
          class="min-h-[44px] px-gutter-md rounded-full font-label text-label-md flex items-center gap-gutter-xs transition"
          :class="category === c ? 'bg-brand-yellow text-on-brand-yellow' : 'bg-dark-surface-container border border-dark-outline-variant hover:border-brand-yellow'"
          @click="category = c"
        >
          {{ c === 'ALL' ? 'All' : catLabel[c] }} <span class="tabular-nums opacity-70">{{ countOf(c) }}</span>
        </button>
      </div>
      <!-- Scrolls on its own, so the Add New Menu button below stays in view however long the menu is. -->
      <div class="overflow-y-auto overscroll-contain max-h-[calc(100vh-440px)] min-h-[260px] -mx-gutter-xs px-gutter-xs">
      <table class="w-full text-left">
        <thead class="sticky top-0 bg-dark-surface-container-low z-10"><tr class="font-label text-label-sm text-dark-on-surface-variant uppercase border-b border-dark-outline-variant"><th class="pb-gutter-sm">Menu item</th><th class="pb-gutter-sm">Price</th><th class="pb-gutter-sm">Linked recipe</th><th class="pb-gutter-sm text-right">Active</th><th class="pb-gutter-sm w-12"><span class="sr-only">Delete</span></th></tr></thead>
        <tbody>
          <tr v-for="m in shownMenus" :key="m.id" class="border-b border-dark-outline-variant cursor-pointer transition-colors" :class="m.id === selectedId ? 'bg-dark-surface-container-high' : 'hover:bg-dark-surface-container'" tabindex="0" @click="selectedId = m.id" @keydown.enter="selectedId = m.id">
            <td class="py-gutter-sm pr-gutter-sm">
              <div class="flex items-center gap-gutter-sm">
                <img v-if="m.imageUrl && !failedImg.has(m.id)" :src="m.imageUrl" alt="" class="w-10 h-10 rounded-full object-cover" @error="failedImg.add(m.id)" />
                <span v-else class="w-10 h-10 rounded-full bg-dark-surface-container-high flex items-center justify-center shrink-0"><span class="material-symbols-outlined text-brand-yellow" aria-hidden="true">{{ m.category === 'DRINK' ? 'local_drink' : m.category === 'ADD_ON' ? 'water_drop' : 'local_pizza' }}</span></span>
                <div class="min-w-0"><div class="font-title text-title-md truncate" :class="m.id === selectedId ? 'text-brand-yellow' : ''">{{ m.name }}</div><div class="font-label text-label-sm text-dark-on-surface-variant">{{ catLabel[m.category] }}<template v-if="m.isHalfHalf"> · Half &amp; Half</template><template v-if="!m.needsKitchen && m.category !== 'ADD_ON'"> · Counter only</template></div></div>
              </div>
            </td>
            <td class="py-gutter-sm pr-gutter-sm font-title text-title-md tabular-nums whitespace-nowrap">{{ priceText(m) }}</td>
            <td class="py-gutter-sm pr-gutter-sm font-body text-body-sm text-dark-on-surface-variant max-w-[260px]">{{ summary(m) }}</td>
            <td class="py-gutter-sm text-right">
              <button type="button" role="switch" :aria-checked="m.isActive" :aria-label="`${m.name} active`" class="relative w-12 h-7 rounded-full transition-colors" :class="m.isActive ? 'bg-brand-yellow' : 'bg-dark-surface-container-highest'" @click.stop="toggleActive(m)">
                <span class="absolute top-1 w-5 h-5 rounded-full transition-all" :class="m.isActive ? 'left-6 bg-on-brand-yellow' : 'left-1 bg-dark-on-surface-variant'"></span>
              </button>
            </td>
            <td class="py-gutter-sm pl-gutter-sm text-right">
              <button type="button" :disabled="deleting === m.id" :aria-label="`Delete ${m.name}`" title="Delete" class="w-10 h-10 rounded-full inline-flex items-center justify-center text-dark-on-surface-variant hover:text-danger hover:bg-dark-surface-container-highest disabled:opacity-40" @click.stop="removeMenu(m)">
                <span class="material-symbols-outlined" aria-hidden="true">delete</span>
              </button>
            </td>
          </tr>
          <tr v-if="!shownMenus.length"><td colspan="5" class="py-gutter-xl text-center text-dark-on-surface-variant">{{ search ? `No menu item matches “${search}”${category === 'ALL' ? '' : ' in this category'}.` : category === 'ALL' ? 'No menu items yet.' : 'Nothing in this category yet.' }}</td></tr>
        </tbody>
      </table>
      </div>
      <button type="button" class="w-full min-h-[56px] shrink-0 rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition flex items-center justify-center gap-gutter-sm" @click="modal = { menu: null }">
        <span class="material-symbols-outlined" aria-hidden="true">add_circle</span>
        Add New Menu
      </button>
    </section>

    <aside class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-gold-border flex flex-col gap-gutter-md sticky top-gutter-lg max-h-[calc(100vh-48px)] overflow-y-auto" aria-label="Edit recipe">
      <template v-if="selected">
        <div class="flex items-start justify-between gap-gutter-sm">
          <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">BOM auto-deduction</span><h2 class="font-headline text-headline-md uppercase">Edit recipe</h2></div>
          <StatusBadge tone="yellow">Per 1 unit</StatusBadge>
        </div>
        <div class="flex items-center justify-between gap-gutter-sm">
          <p class="font-body text-body-sm text-dark-on-surface-variant">Selected: <span class="text-dark-on-surface">{{ selected.name }}</span> · {{ priceText(selected) }}</p>
          <button type="button" class="min-h-[36px] px-gutter-md rounded-full border border-dark-outline-variant hover:border-brand-yellow font-label text-label-sm" @click="modal = { menu: selected }">Edit details</button>
        </div>
        <p v-if="selected.category === 'ADD_ON'" class="font-body text-body-sm text-dark-on-surface-variant">Add-on: follows its pizza.</p>
        <label v-else class="flex items-center gap-gutter-sm min-h-[44px] cursor-pointer">
          <input type="checkbox" :checked="selected.needsKitchen" class="w-5 h-5 accent-[#FFD000]" :aria-label="`${selected.name} sent to kitchen`" @change="toggleKitchen(selected, $event)" />
          <span class="font-label text-label-md">Send to kitchen</span>
          <span class="font-body text-body-sm text-dark-on-surface-variant">· untick for water, cans</span>
        </label>

        <div v-if="selected.category === 'SIGNATURE_PIZZA'" class="p-gutter-md rounded-lg bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm" aria-label="Sizes and prices">
          <div class="flex items-center justify-between gap-gutter-sm">
            <span class="font-label text-label-sm text-brand-yellow uppercase">Sizes &amp; prices</span>
            <span class="font-label text-label-sm text-dark-on-surface-variant">{{ selected.isHalfHalf ? 'Trays only' : 'Portion = share of recipe' }}</span>
          </div>
          <div class="grid grid-cols-[1fr_auto_auto] items-center gap-x-gutter-sm gap-y-gutter-xs">
            <span></span><span class="font-label text-label-sm text-dark-on-surface-variant uppercase text-right w-24">Price</span><span class="font-label text-label-sm text-dark-on-surface-variant uppercase text-right w-20">Portion</span>
            <template v-for="z in allowedSizes" :key="z">
              <label class="flex items-center gap-gutter-sm min-h-[40px]"><input v-model="sizeDraft[z].enabled" type="checkbox" class="w-5 h-5 accent-[#FFD000]" :aria-label="`${SIZE_LABEL[z]} on sale`" /><span class="font-title text-title-md" :class="sizeDraft[z].enabled ? '' : 'text-dark-on-surface-variant'">{{ SIZE_LABEL[z] }}</span></label>
              <input v-model.number="sizeDraft[z].price" type="number" min="0" step="1" :disabled="!sizeDraft[z].enabled" :aria-label="`${SIZE_LABEL[z]} price`" class="w-24 min-h-[40px] text-right px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums text-brand-yellow font-title disabled:opacity-40" />
              <input v-model.number="sizeDraft[z].portionFactor" type="number" min="0" step="any" :disabled="!sizeDraft[z].enabled" :aria-label="`${SIZE_LABEL[z]} portion`" class="w-20 min-h-[40px] text-right px-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none tabular-nums font-title disabled:opacity-40" />
            </template>
          </div>
          <p class="font-body text-body-sm text-dark-on-surface-variant">{{ selected.isHalfHalf ? 'Priced like any other item (e.g. at or near your highest pizza). Each half deducts half of that pizza\'s recipe × its portion.' : 'Portion 1 = the recipe below as written; 0.6 uses 60% of it, 0.125 = one eighth. With no size ticked the pizza sells at its plain price.' }}</p>
          <button type="button" :disabled="!sizesDirty || sizeSaving" class="min-h-[44px] rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md disabled:opacity-40" @click="saveSizes">{{ sizeSaving ? 'Saving…' : sizesDirty ? 'Save sizes' : 'Sizes saved' }}</button>
        </div>

        <p v-if="selected.isHalfHalf" class="p-gutter-sm rounded-lg bg-dark-surface-container border border-dark-outline-variant font-body text-body-sm text-dark-on-surface-variant">Half &amp; Half has no recipe of its own. The cashier picks two pizzas and stock is deducted half-and-half from their recipes.</p>
        <template v-else>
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
            <option v-for="i in available" :key="i.id" :value="i.id">{{ i.name }} ({{ i.unit }}) · {{ TYPE_LABEL[i.type] }}</option>
          </select>
          <button type="button" :disabled="!addId" class="min-h-[44px] px-gutter-md rounded-full border border-dark-outline-variant font-label text-label-md disabled:opacity-40" @click="addIngredient">Add</button>
        </div>

        <button type="button" :disabled="!dirty || saving" class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg disabled:opacity-40 flex items-center justify-center gap-gutter-xs" @click="saveRecipe">
          <span class="material-symbols-outlined" aria-hidden="true">save</span>{{ saving ? 'Saving…' : dirty ? 'Save changes' : 'No changes' }}
        </button>
        </template>
        <p v-if="toast" role="status" class="p-gutter-sm rounded-lg text-center font-label text-label-md" :class="toast.ok ? 'bg-success text-on-success' : 'bg-danger text-on-danger'">{{ toast.text }}</p>
      </template>
      <p v-else class="text-dark-on-surface-variant">Select a menu item.</p>
    </aside>
    </div>

    <MenuModal v-if="modal" :menu="modal.menu" :start-category="category === 'ALL' ? undefined : category" @close="modal = null" @saved="onModalSaved" />
  </div>
</template>
