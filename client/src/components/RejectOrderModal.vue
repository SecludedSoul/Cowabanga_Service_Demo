<script setup lang="ts">
import { computed, ref } from 'vue';
import { useScrollLock } from '@/lib/scrollLock';
import { KITCHEN_REASONS } from '@/lib/rejectReasons';
import type { Order } from '@/lib/types';

/**
 * Kitchen: reject a whole order. Step 1 = tick why (checklist + note), step 2 = "are you sure?".
 * Nothing is deleted: the order goes to the cashier, who confirms or sends it back.
 */
const props = defineProps<{ order: Order; busy: boolean; error: string }>();
const emit = defineEmits<{ close: []; submit: [reasons: string[], note: string] }>();
useScrollLock();

const step = ref<1 | 2>(1);
const picked = ref<string[]>([]);
const note = ref('');
const needsNote = computed(() => picked.value.includes('OTHER'));
const canContinue = computed(() => picked.value.length > 0 && (!needsNote.value || note.value.trim().length >= 3));
const labels = computed(() => KITCHEN_REASONS.filter((r) => picked.value.includes(r.code)).map((r) => r.label));

function toggle(code: string) {
  picked.value = picked.value.includes(code) ? picked.value.filter((c) => c !== code) : [...picked.value, code];
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div role="dialog" aria-modal="true" class="relative w-full max-w-md max-h-[92vh] overflow-y-auto p-gutter-lg rounded-xl bg-dark-surface-container border border-danger flex flex-col gap-gutter-md">
      <div class="flex flex-col">
        <span class="font-label text-label-sm text-danger uppercase">Reject order</span>
        <h2 class="font-headline text-headline-md uppercase">#{{ order.orderNumber }}</h2>
      </div>

      <template v-if="step === 1">
        <p class="font-body text-body-md text-dark-on-surface-variant">Why can the kitchen not make this order? The whole order is rejected and the cashier is told.</p>
        <div class="flex flex-col gap-gutter-xs" role="group" aria-label="Reasons">
          <label v-for="r in KITCHEN_REASONS" :key="r.code" class="min-h-[48px] px-gutter-md rounded-full border flex items-center gap-gutter-sm cursor-pointer" :class="picked.includes(r.code) ? 'border-danger' : 'border-dark-outline-variant'">
            <input type="checkbox" class="w-5 h-5 accent-[#EF4444]" :checked="picked.includes(r.code)" @change="toggle(r.code)" />
            <span class="font-label text-label-md">{{ r.label }}</span>
          </label>
        </div>
        <label class="flex flex-col gap-gutter-xs">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Note {{ needsNote ? '(required)' : '(optional, e.g. which ingredient)' }}</span>
          <input v-model="note" maxlength="300" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" />
        </label>
        <div class="flex justify-end gap-gutter-sm">
          <button type="button" class="min-h-[48px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="emit('close')">Cancel</button>
          <button type="button" :disabled="!canContinue" class="min-h-[48px] px-gutter-lg rounded-full bg-danger text-on-danger font-label text-label-md disabled:opacity-40" @click="step = 2">Continue</button>
        </div>
      </template>

      <template v-else>
        <p class="font-title text-title-md">Are you sure you want to reject #{{ order.orderNumber }}?</p>
        <ul class="list-disc pl-gutter-lg font-body text-body-md text-dark-on-surface-variant">
          <li v-for="l in labels" :key="l">{{ l }}</li>
        </ul>
        <p v-if="note.trim()" class="font-body text-body-md">“{{ note.trim() }}”</p>
        <p class="font-body text-body-sm text-dark-on-surface-variant">The order leaves your list and goes to the cashier, who confirms the rejection or sends it back to you.</p>
        <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>
        <div class="flex justify-end gap-gutter-sm">
          <button type="button" :disabled="busy" class="min-h-[48px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="step = 1">Back</button>
          <button type="button" :disabled="busy" class="min-h-[48px] px-gutter-lg rounded-full bg-danger text-on-danger font-label text-label-md disabled:opacity-60" @click="emit('submit', picked, note)">{{ busy ? 'Rejecting…' : 'Yes, reject order' }}</button>
        </div>
      </template>
    </div>
  </div>
</template>
