<script setup lang="ts">
import { computed, ref } from 'vue';
import { useScrollLock } from '@/lib/scrollLock';
import { formatTHBLong } from '@/lib/format';
import { groupOrderItems } from '@/lib/orderItems';
import { RESOLUTIONS, reasonLabel } from '@/lib/rejectReasons';
import type { Order } from '@/lib/types';

/**
 * Counter: the kitchen rejected this order. Either confirm it (pick what happened with the customer; stock goes back
 * and the sale no longer counts) or send it back so the kitchen makes it after all.
 */
const props = defineProps<{ order: Order; busy: boolean; error: string }>();
const emit = defineEmits<{ close: []; confirm: [resolution: string, note: string]; sendBack: [] }>();
useScrollLock();

const paid = computed(() => props.order.paymentStatus === 'PAID');
// A paid order is refunded (or the customer changed their mind); an unpaid one has nothing to refund.
const choices = computed(() => RESOLUTIONS.filter((r) => r.paid === 'any' || (r.paid === 'paid') === paid.value));
const resolution = ref('');
const note = ref('');
const canConfirm = computed(() => !!resolution.value && (resolution.value !== 'OTHER' || note.value.trim().length >= 3));

function confirm() {
  if (!canConfirm.value || props.busy) return;
  const label = choices.value.find((c) => c.code === resolution.value)?.label ?? '';
  if (!window.confirm(`Cancel #${props.order.orderNumber}?\n\n${label}\nThe stock goes back and this sale will not count. This cannot be undone.`)) return;
  emit('confirm', resolution.value, note.value);
}
function sendBack() {
  if (props.busy) return;
  if (window.confirm(`Send #${props.order.orderNumber} back to the kitchen? The kitchen will have to make it.`)) emit('sendBack');
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <div role="dialog" aria-modal="true" class="relative w-full max-w-lg max-h-[92vh] overflow-y-auto p-gutter-lg rounded-xl bg-dark-surface-container border border-danger flex flex-col gap-gutter-md">
      <div class="flex items-start justify-between gap-gutter-sm">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-danger uppercase">Rejected by the kitchen</span>
          <h2 class="font-headline text-headline-md uppercase">#{{ order.orderNumber }}</h2>
        </div>
        <button type="button" aria-label="Close" class="w-12 h-12 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" @click="emit('close')">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>

      <div class="p-gutter-md rounded-lg bg-dark-surface border border-dark-outline-variant flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Why ({{ order.rejectedByName ?? 'kitchen' }})</span>
        <ul class="list-disc pl-gutter-lg font-body text-body-md">
          <li v-for="c in order.rejectReasons" :key="c">{{ reasonLabel(c) }}</li>
        </ul>
        <p v-if="order.rejectNote" class="font-body text-body-md">“{{ order.rejectNote }}”</p>
      </div>

      <ul class="font-body text-body-md text-dark-on-surface-variant">
        <li v-for="g in groupOrderItems(order.items)" :key="g.item.id">
          {{ g.item.quantity }}× {{ g.item.name }}
          <span v-for="a in g.addOns" :key="a.id" class="block pl-gutter-md text-brand-yellow">+ {{ a.name }}</span>
        </li>
      </ul>
      <div class="flex items-center justify-between border-t border-dark-outline-variant pt-gutter-sm">
        <span class="font-label text-label-md uppercase" :class="paid ? 'text-warning' : 'text-dark-on-surface-variant'">{{ paid ? `PAID by ${order.paymentMethod}: refund needed` : 'Not paid' }}</span>
        <span class="font-title text-title-lg text-brand-yellow tabular-nums">{{ formatTHBLong(order.totalAmount) }}</span>
      </div>

      <div class="flex flex-col gap-gutter-xs" role="radiogroup" aria-label="What happened with the customer">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">What happened with the customer?</span>
        <label v-for="c in choices" :key="c.code" class="min-h-[48px] px-gutter-md rounded-full border flex items-center gap-gutter-sm cursor-pointer" :class="resolution === c.code ? 'border-brand-yellow' : 'border-dark-outline-variant'">
          <input v-model="resolution" type="radio" name="resolution" :value="c.code" class="w-5 h-5 accent-[#FFD000]" />
          <span class="font-label text-label-md">{{ c.label }}</span>
        </label>
        <input v-model="note" maxlength="300" :placeholder="resolution === 'OTHER' ? 'Note (required)' : 'Note (optional)'" class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none" />
      </div>
      <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>

      <div class="flex flex-col gap-gutter-sm">
        <button type="button" :disabled="!canConfirm || busy" class="min-h-[52px] rounded-full bg-danger text-on-danger font-label text-label-lg disabled:opacity-40" @click="confirm">{{ busy ? 'Working…' : 'Confirm: cancel this order' }}</button>
        <button type="button" :disabled="busy" class="min-h-[48px] rounded-full border border-dark-outline-variant hover:border-brand-yellow font-label text-label-md disabled:opacity-40" @click="sendBack">Send back to the kitchen instead</button>
      </div>
    </div>
  </div>
</template>
