<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import LiffShell from '@/components/liff/LiffShell.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { api, ApiError } from '@/lib/api';
import { DUTY_LABEL, type Shift } from '@/lib/types';

interface TodayResponse {
  date: string;
  shift: Shift | null;
  isHeadShift: boolean;
  headShiftName: string | null;
}

const today = ref<TodayResponse | null>(null);
const approvals = ref<Shift[]>([]);
const loaded = ref(false);
const error = ref('');
const busy = ref<string | null>(null);

// Live Asia/Bangkok clock with seconds
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const clock = ref(clockFmt.format(new Date()));
let clockTimer: number | undefined;
let pollTimer: number | undefined;

const shift = computed(() => today.value?.shift ?? null);
const att = computed(() => shift.value?.attendance ?? null);
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

async function refresh() {
  try {
    today.value = await api<TodayResponse>('/shifts/me/today');
    approvals.value = today.value.isHeadShift ? (await api<{ approvals: Shift[] }>('/shifts/approvals')).approvals : [];
    error.value = '';
  } catch (e) {
    error.value = message(e);
  } finally {
    loaded.value = true;
  }
}

async function act(key: string, fn: () => Promise<unknown>) {
  busy.value = key;
  error.value = '';
  try {
    await fn();
  } catch (e) {
    error.value = message(e);
  } finally {
    busy.value = null;
    await refresh();
  }
}

const clockIn = () => act('clock', () => api('/shifts/clock-in', { method: 'POST', body: {} }));
const clockOut = () => act('clock', () => api('/shifts/clock-out', { method: 'POST', body: {} }));
const decide = (s: Shift, verb: 'verify' | 'reject') =>
  act(s.attendance!.id, () => api(`/shifts/attendance/${s.attendance!.id}/${verb}`, { method: 'POST', body: {} }));

const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

onMounted(() => {
  clockTimer = window.setInterval(() => (clock.value = clockFmt.format(new Date())), 1000);
  void refresh();
  pollTimer = window.setInterval(refresh, 10_000); // pick up approvals / decisions made on other phones
});
onBeforeUnmount(() => {
  window.clearInterval(clockTimer);
  window.clearInterval(pollTimer);
});
</script>

<template>
  <LiffShell>
    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>
    <p v-if="!loaded" class="text-dark-on-surface-variant text-center py-gutter-xl">Loading…</p>

    <!-- Today's shift -->
    <section v-else class="p-gutter-md rounded-xl bg-dark-surface-container border border-dark-gold-border flex flex-col gap-gutter-md" aria-label="Today's shift">
      <div class="flex items-center justify-between gap-gutter-sm">
        <span class="font-label text-label-sm text-brand-yellow uppercase">Today's shift</span>
        <StatusBadge v-if="today?.isHeadShift" tone="yellow">HeadShift</StatusBadge>
      </div>

      <template v-if="shift">
        <div class="flex flex-col gap-gutter-xs">
          <h1 class="font-headline text-headline-lg-mobile tabular-nums">{{ shift.start }} – {{ shift.end }} BKK</h1>
          <p class="text-dark-on-surface-variant">Duty: {{ DUTY_LABEL[shift.duty] }}</p>
        </div>

        <div class="px-gutter-md py-gutter-sm rounded-full bg-dark-surface border border-dark-outline-variant flex items-center justify-between gap-gutter-sm">
          <span class="font-label text-label-sm text-dark-on-surface-variant">Assigned HeadShift</span>
          <span class="font-label text-label-md text-brand-yellow truncate">{{ today?.headShiftName ?? 'Not assigned' }}</span>
        </div>

        <div v-if="att" class="flex flex-wrap items-center gap-gutter-sm">
          <StatusBadge v-if="att.status === 'VERIFIED'" tone="success">Verified</StatusBadge>
          <StatusBadge v-else-if="att.status === 'PENDING'" tone="warning">Pending HeadShift approval</StatusBadge>
          <StatusBadge v-else tone="danger">Rejected</StatusBadge>
          <span class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">
            In {{ hhmm(att.clockInAt) }}<template v-if="att.clockOutAt"> · Out {{ hhmm(att.clockOutAt) }}</template>
          </span>
          <StatusBadge v-if="att.late" tone="warning">Late</StatusBadge>
        </div>

        <button
          v-if="!att"
          type="button"
          :disabled="busy === 'clock'"
          class="w-full min-h-[56px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition flex items-center justify-center gap-gutter-sm disabled:opacity-60"
          @click="clockIn"
        >
          <span class="material-symbols-outlined" aria-hidden="true">fingerprint</span>
          Clock In · <span class="tabular-nums">{{ clock }}</span>
        </button>
        <button
          v-else-if="!att.clockOutAt && att.status !== 'REJECTED'"
          type="button"
          :disabled="busy === 'clock'"
          class="w-full min-h-[56px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg active:scale-95 transition flex items-center justify-center gap-gutter-sm disabled:opacity-60"
          @click="clockOut"
        >
          <span class="material-symbols-outlined" aria-hidden="true">logout</span>
          Clock Out · <span class="tabular-nums">{{ clock }}</span>
        </button>
        <p v-else-if="att.status === 'REJECTED'" class="text-danger font-label text-label-md">
          Your clock-in was rejected. Please talk to your HeadShift or manager.
        </p>
        <p v-else class="text-success font-label text-label-md">Shift complete. Thanks!</p>
      </template>

      <p v-else class="text-dark-on-surface-variant py-gutter-md">You have no shift scheduled today. Ask your manager if this looks wrong.</p>
    </section>

    <!-- HeadShift approvals: shown only if today's shifts say this user is HeadShift -->
    <section v-if="today?.isHeadShift" aria-label="HeadShift approvals" class="flex flex-col gap-gutter-md">
      <div class="flex items-center justify-between gap-gutter-sm">
        <span class="font-label text-label-sm text-warning uppercase">HeadShift approval</span>
        <StatusBadge :tone="approvals.length ? 'warning' : 'neutral'">{{ approvals.length }} pending</StatusBadge>
      </div>
      <p v-if="!approvals.length" class="text-dark-on-surface-variant font-body text-body-md">Nobody is waiting for approval.</p>
      <article v-for="s in approvals" :key="s.id" class="p-gutter-md rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-md">
        <div class="flex items-center justify-between gap-gutter-sm">
          <div class="min-w-0">
            <h2 class="font-headline text-headline-md truncate">{{ s.staffName }}</h2>
            <p class="text-dark-on-surface-variant font-body text-body-sm tabular-nums">
              {{ DUTY_LABEL[s.duty] }} · Requested {{ hhmm(s.attendance!.clockInAt) }} BKK
            </p>
          </div>
          <StatusBadge tone="warning">Pending</StatusBadge>
        </div>
        <div class="grid grid-cols-2 gap-gutter-sm">
          <button type="button" :disabled="busy === s.attendance!.id" class="min-h-[52px] rounded-full bg-success text-on-success font-label text-label-lg flex items-center justify-center gap-gutter-xs active:scale-95 transition disabled:opacity-60" @click="decide(s, 'verify')">
            <span class="material-symbols-outlined" aria-hidden="true">check</span> Confirm
          </button>
          <button type="button" :disabled="busy === s.attendance!.id" class="min-h-[52px] rounded-full bg-danger/25 text-danger border border-danger font-label text-label-lg flex items-center justify-center gap-gutter-xs active:scale-95 transition disabled:opacity-60" @click="decide(s, 'reject')">
            <span class="material-symbols-outlined" aria-hidden="true">close</span> Reject
          </button>
        </div>
      </article>
    </section>
  </LiffShell>
</template>
