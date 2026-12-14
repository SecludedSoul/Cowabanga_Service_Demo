<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatTHBLong } from '@/lib/format';
import { useScrollLock } from '@/lib/scrollLock';
import type { Order } from '@/lib/types';

/**
 * Manager / Owner: cancel an order for good (Void). Step 1 = reason + whether the ingredients go back to stock,
 * step 2 = "are you sure". The order is kept (never deleted) and the action is written to the audit log.
 */
const props = defineProps<{ order: Order; busy: boolean; error: string }>();
const emit = defineEmits<{ close: []; submit: [reason: string, returnStock: boolean] }>();
useScrollLock();

const step = ref<1 | 2>(1);
const reason = ref('');
const returnStock = ref(true);
const canContinue = computed(() => reason.value.trim().length >= 3);
const paid = computed(() => props.order.paymentStatus === 'PAID');
</script>

<template>
  <div class="fixed inset-0 z-[60] flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div role="dialog" aria-modal="true" class="relative w-full max-w-md max-h-[92vh] overflow-y-auto p-gutter-lg rounded-xl bg-dark-surface-container border border-danger flex flex-col gap-gutter-md">
      <div class="flex flex-col">
        <span class="font-label text-label-sm text-danger uppercase">Void order</span>
        <h2 class="font-headline text-headline-md uppercase">#{{ order.orderNumber }} · {{ formatTHBLong(order.totalAmount) }}</h2>
      </div>

      <template v-if="step === 1">
        <p class="font-body text-body-md text-dark-on-surface-variant">Use this for an order that should never have been rung up. It is removed from today's sales and kept in the records with your name and reason.</p>
        <label class="flex flex-col gap-gutter-xs">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Reason (required)</span>
          <input v-model="reason" maxlength="300" placeholder="e.g. pressed the wrong item" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" />
        </label>
        <label class="flex items-start gap-gutter-sm min-h-[48px] cursor-pointer">
          <input v-model="returnStock" type="checkbox" class="mt-1 w-5 h-5 accent-[#FFD000]" />
          <span class="flex flex-col">
            <span class="font-label text-label-md">Return the ingredients to stock</span>
            <span class="font-body text-body-sm text-dark-on-surface-variant">Keep ticked if the food was not made. Untick if it was already cooked or served (the ingredients are used up).</span>
          </span>
        </label>
        <p v-if="paid" class="font-body text-body-sm text-warning">This order is paid. The app only removes the sale from the totals: give the money back to the customer yourself.</p>
        <div class="flex justify-end gap-gutter-sm">
          <button type="button" class="min-h-[48px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="emit('close')">Cancel</button>
          <button type="button" :disabled="!canContinue" class="min-h-[48px] px-gutter-lg rounded-full bg-danger text-on-danger font-label text-label-md disabled:opacity-40" @click="step = 2">Continue</button>
        </div>
      </template>

      <template v-else>
        <p class="font-title text-title-md">Are you sure you want to void #{{ order.orderNumber }}?</p>
        <ul class="list-disc pl-gutter-lg font-body text-body-md text-dark-on-surface-variant">
          <li>“{{ reason.trim() }}”</li>
          <li>{{ returnStock ? 'Ingredients go back to stock' : 'Ingredients are NOT returned to stock' }}</li>
          <li>It leaves today's sales. This cannot be undone.</li>
        </ul>
        <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>
        <div class="flex justify-end gap-gutter-sm">
          <button type="button" :disabled="busy" class="min-h-[48px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="step = 1">Back</button>
          <button type="button" :disabled="busy" class="min-h-[48px] px-gutter-lg rounded-full bg-danger text-on-danger font-label text-label-md disabled:opacity-60" @click="emit('submit', reason.trim(), returnStock)">{{ busy ? 'Voiding…' : 'Yes, void order' }}</button>
        </div>
      </template>
    </div>
  </div>
</template>
