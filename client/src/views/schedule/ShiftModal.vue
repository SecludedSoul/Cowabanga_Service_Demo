<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { useScrollLock } from '@/lib/scrollLock';
import { api, ApiError } from '@/lib/api';
import { DUTY_LABEL, type Shift, type ShiftDuty } from '@/lib/types';

const props = defineProps<{
  staff: Array<{ id: string; displayName: string }>;
  shift: Shift | null; // null = assign new
  presetStaffId?: string;
  presetDate: string;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();
useScrollLock(); // the page behind stays put while this dialog is open

const form = reactive({
  staffId: '',
  date: '',
  start: '16:00',
  end: '00:00',
  duty: 'LINE_COOK' as ShiftDuty,
  isHeadShift: false,
});
const error = ref('');
const busy = ref(false);

watch(
  () => [props.shift, props.presetStaffId, props.presetDate] as const,
  () => {
    const s = props.shift;
    form.staffId = s?.staffId ?? props.presetStaffId ?? props.staff[0]?.id ?? '';
    form.date = s?.date ?? props.presetDate;
    form.start = s?.start ?? '16:00';
    form.end = s?.end ?? '00:00';
    form.duty = s?.duty ?? 'LINE_COOK';
    form.isHeadShift = s?.isHeadShift ?? false;
  },
  { immediate: true },
);

const locked = !!props.shift?.attendance; // person/date can't move once there is a clock-in

async function run(fn: () => Promise<unknown>) {
  busy.value = true;
  error.value = '';
  try {
    await fn();
    emit('saved');
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
  } finally {
    busy.value = false;
  }
}

const save = () =>
  run(() =>
    props.shift
      ? api(`/shifts/${props.shift.id}`, { method: 'PATCH', body: locked ? { start: form.start, end: form.end, duty: form.duty, isHeadShift: form.isHeadShift } : { ...form } })
      : api('/shifts', { body: { ...form } }),
  );
const remove = () => run(() => api(`/shifts/${props.shift!.id}`, { method: 'DELETE' }));

const field = 'min-h-[44px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none disabled:opacity-50';
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center p-gutter-md">
    <div class="absolute inset-0 bg-black/70 touch-none" @click="emit('close')"></div>
    <form role="dialog" aria-modal="true" :aria-label="shift ? 'Edit shift' : 'Assign shift'" class="relative w-full max-w-md max-h-[92vh] overflow-y-auto p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md" @submit.prevent="save">
      <div class="flex flex-col">
        <span class="font-label text-label-sm text-brand-yellow uppercase">{{ shift ? 'Edit shift' : 'Assign shift' }}</span>
        <h2 class="font-headline text-headline-md uppercase">{{ shift ? shift.staffName : 'New shift' }}</h2>
      </div>

      <label class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Staff</span>
        <select v-model="form.staffId" :disabled="locked" :class="field" required>
          <option v-for="s in staff" :key="s.id" :value="s.id">{{ s.displayName }}</option>
        </select>
      </label>
      <label class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Date</span>
        <input v-model="form.date" type="date" :disabled="locked" required :class="[field, '[color-scheme:dark]']" />
      </label>
      <div class="grid grid-cols-2 gap-gutter-md">
        <label class="flex flex-col gap-gutter-xs">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Start (BKK)</span>
          <input v-model="form.start" type="time" required :class="[field, '[color-scheme:dark]']" />
        </label>
        <label class="flex flex-col gap-gutter-xs">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">End (BKK)</span>
          <input v-model="form.end" type="time" required :class="[field, '[color-scheme:dark]']" />
        </label>
      </div>
      <label class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Duty</span>
        <select v-model="form.duty" :class="field">
          <option v-for="(label, key) in DUTY_LABEL" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label class="flex items-center gap-gutter-sm min-h-[44px]">
        <input v-model="form.isHeadShift" type="checkbox" class="w-5 h-5 accent-[#FFD000]" />
        <span class="font-label text-label-md">HeadShift for this day <span class="text-dark-on-surface-variant">(replaces the current one)</span></span>
      </label>

      <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>

      <div class="flex items-center justify-between gap-gutter-sm">
        <button v-if="shift && !locked" type="button" :disabled="busy" class="min-h-[44px] px-gutter-md rounded-full border border-danger text-danger font-label text-label-md" @click="remove">Remove</button>
        <span v-else></span>
        <div class="flex gap-gutter-sm">
          <button type="button" class="min-h-[44px] px-gutter-lg rounded-full border border-dark-outline-variant font-label text-label-md" @click="emit('close')">Cancel</button>
          <button type="submit" :disabled="busy" class="min-h-[44px] px-gutter-lg rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md disabled:opacity-60">Save</button>
        </div>
      </div>
    </form>
  </div>
</template>
