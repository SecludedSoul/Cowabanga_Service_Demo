<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { useScrollLock } from '@/lib/scrollLock';
import { api, ApiError } from '@/lib/api';
import { shrinkPhoto } from '@/lib/photo';
import type { AdminMenu, MenuCategory } from '@/lib/types';

const props = defineProps<{ menu: AdminMenu | null; startCategory?: MenuCategory }>(); // menu null = create, in startCategory
const emit = defineEmits<{ close: []; saved: [menu: AdminMenu] }>();
useScrollLock(); // the page behind stays put while this dialog is open

const form = reactive({
  name: props.menu?.name ?? '',
  category: (props.menu?.category ?? props.startCategory ?? 'SIGNATURE_PIZZA') as MenuCategory,
  price: props.menu?.price ?? 0,
  description: props.menu?.description ?? '',
  imageUrl: props.menu?.imageUrl ?? '',
  isHalfHalf: props.menu?.isHalfHalf ?? false,
});
// Once sizes are ticked in the recipe panel they set the prices; this field is then only a reference.
const hasSizes = props.menu?.sizes.some((s) => s.isActive) ?? false;
const error = ref('');
const busy = ref(false);

// The photo is stored as soon as it is picked; the menu item only points at it after Save.
const uploading = ref(false);
const previewFailed = ref(false);
watch(() => form.imageUrl, () => (previewFailed.value = false));
async function pickPhoto(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // picking the same file again must fire again
  if (!file) return;
  uploading.value = true;
  error.value = '';
  try {
    const res = await api<{ imageUrl: string }>('/admin/menu-photos', { body: await shrinkPhoto(file) });
    form.imageUrl = res.imageUrl;
  } catch (err) {
    error.value = err instanceof TypeError ? 'Could not reach the server' : (err as Error).message;
  } finally {
    uploading.value = false;
  }
}

async function save() {
  busy.value = true;
  error.value = '';
  const body = {
    name: form.name,
    category: form.category,
    price: Number(form.price),
    description: form.description.trim() || null,
    imageUrl: form.imageUrl.trim() || null,
    isHalfHalf: form.category === 'SIGNATURE_PIZZA' && form.isHalfHalf,
  };
  try {
    const res = props.menu
      ? await api<{ menu: AdminMenu }>(`/admin/menus/${props.menu.id}`, { method: 'PATCH', body })
      // A new drink is usually bottled or canned, so it starts as counter-only; change it with the switch in the list.
      : await api<{ menu: AdminMenu }>('/admin/menus', { body: { ...body, needsKitchen: form.category !== 'DRINK' } });
    emit('saved', res.menu);
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
  } finally {
    busy.value = false;
  }
}
const field = 'min-h-[44px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none';
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <form role="dialog" aria-modal="true" class="relative w-full max-w-md max-h-[92vh] overflow-y-auto p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md" @submit.prevent="save">
      <div class="flex flex-col">
        <span class="font-label text-label-sm text-brand-yellow uppercase">{{ menu ? 'Edit menu item' : 'Add menu item' }}</span>
        <h2 class="font-headline text-headline-md uppercase">{{ menu?.name ?? 'New menu item' }}</h2>
      </div>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Name</span><input v-model="form.name" required maxlength="80" :class="field" /></label>
      <div class="grid grid-cols-2 gap-gutter-md">
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Category</span>
          <select v-model="form.category" :class="field"><option value="SIGNATURE_PIZZA">Signature pizza</option><option value="DRINK">Drink</option><option value="ADD_ON">Add-on</option></select>
        </label>
        <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Price (THB)</span><input v-model.number="form.price" type="number" min="0" step="1" required :disabled="hasSizes" :title="hasSizes ? 'Prices are set per size' : ''" :class="[field, 'tabular-nums', hasSizes ? 'opacity-50' : '']" /></label>
      </div>
      <p v-if="hasSizes" class="-mt-gutter-sm font-body text-body-sm text-dark-on-surface-variant">This item is sold in sizes: set each price in the Sizes &amp; prices panel.</p>
      <label v-if="form.category === 'SIGNATURE_PIZZA'" class="flex items-start gap-gutter-sm min-h-[44px]"><input v-model="form.isHalfHalf" type="checkbox" class="mt-1 w-5 h-5 accent-[#FFD000]" /><span class="flex flex-col"><span class="font-label text-label-md">Half &amp; Half pizza</span><span class="font-body text-body-sm text-dark-on-surface-variant">The cashier picks two flavours for this item. It has no recipe of its own.</span></span></label>
      <label class="flex flex-col gap-gutter-xs"><span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Description</span><input v-model="form.description" maxlength="200" :class="field" /></label>
      <div class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Photo (optional)</span>
        <div class="flex items-center gap-gutter-md">
          <img v-if="form.imageUrl.trim() && !previewFailed" :src="form.imageUrl.trim()" alt="Menu photo" class="w-32 h-24 shrink-0 rounded-xl object-cover border border-dark-outline-variant" @error="previewFailed = true" />
          <div v-else class="w-32 h-24 shrink-0 rounded-xl border border-dark-outline-variant bg-dark-surface-container-high flex flex-col items-center justify-center text-dark-on-surface-variant">
            <span class="material-symbols-outlined">image</span><span class="font-label text-label-sm">{{ previewFailed ? 'Not found' : 'No photo' }}</span>
          </div>
          <div class="flex flex-col gap-gutter-sm">
            <label class="min-h-[48px] px-gutter-lg rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md flex items-center justify-center gap-gutter-xs cursor-pointer focus-within:ring-2 focus-within:ring-brand-yellow" :class="uploading ? 'opacity-60 pointer-events-none' : ''">
              <span class="material-symbols-outlined">upload</span>{{ uploading ? 'Uploading…' : form.imageUrl.trim() ? 'Change photo' : 'Choose photo' }}
              <input type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" :disabled="uploading" @change="pickPhoto" />
            </label>
            <button v-if="form.imageUrl.trim()" type="button" :disabled="uploading" class="min-h-[44px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="form.imageUrl = ''">Remove photo</button>
          </div>
        </div>
        <label class="flex flex-col gap-gutter-xs"><span class="font-body text-body-sm text-dark-on-surface-variant">or paste a picture link (https://…)</span><input v-model="form.imageUrl" :class="field" /></label>
      </div>
      <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>
      <div class="flex justify-end gap-gutter-sm">
        <button type="button" class="min-h-[44px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="emit('close')">Cancel</button>
        <button type="submit" :disabled="busy || uploading" class="min-h-[44px] px-gutter-lg rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md disabled:opacity-60">Save</button>
      </div>
    </form>
  </div>
</template>
