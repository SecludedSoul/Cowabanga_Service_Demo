<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import DesktopShell from '@/components/DesktopShell.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { api, ApiError } from '@/lib/api';
import { DUTY_LABEL, type Shift } from '@/lib/types';
import ShiftModal from './ShiftModal.vue';

interface WeekResponse {
  today: string;
  weekStart: string;
  days: string[];
  staff: Array<{ id: string; displayName: string; role: string }>;
  shifts: Shift[];
}

const data = ref<WeekResponse | null>(null);
const week = ref<string | undefined>(undefined); // any date in the week; undefined = current
const error = ref('');
const modal = ref<{ shift: Shift | null; staffId?: string; date: string } | null>(null);
let poll: number | undefined;

async function load() {
  try {
    data.value = await api<WeekResponse>(`/shifts${week.value ? `?week=${week.value}` : ''}`);
    error.value = '';
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
  }
}

function shiftWeek(delta: number) {
  if (!data.value) return;
  const d = new Date(`${data.value.weekStart}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta * 7);
  week.value = d.toISOString().slice(0, 10);
  void load();
}

const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric' });
const rangeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const dayHeader = (d: string) => dayFmt.format(new Date(`${d}T00:00:00Z`)).toUpperCase();
const range = computed(() =>
  data.value ? `${rangeFmt.format(new Date(`${data.value.days[0]}T00:00:00Z`))} – ${rangeFmt.format(new Date(`${data.value.days[6]}T00:00:00Z`))}` : '',
);

const cell = (staffId: string, day: string) => data.value?.shifts.find((s) => s.staffId === staffId && s.date === day) ?? null;
const rows = computed(() => data.value?.staff ?? []);
const todayRoster = computed(() => (data.value?.shifts ?? []).filter((s) => s.date === data.value!.today));

function attendanceBadge(s: Shift): { tone: 'success' | 'warning' | 'danger' | 'neutral'; label: string } {
  const a = s.attendance;
  if (!a) return { tone: 'neutral', label: 'Not clocked in' };
  if (a.status === 'VERIFIED') return { tone: 'success', label: 'Verified' };
  if (a.status === 'REJECTED') return { tone: 'danger', label: 'Rejected' };
  return { tone: 'warning', label: 'Pending HeadShift' };
}
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

const csvHref = computed(() => (data.value ? `/api/shifts/payroll.csv?from=${data.value.days[0]}&to=${data.value.days[6]}` : '#'));

function onSaved() {
  modal.value = null;
  void load();
}

onMounted(() => {
  void load();
  poll = window.setInterval(load, 15_000); // live verification status
});
onBeforeUnmount(() => window.clearInterval(poll));
</script>

<template>
  <DesktopShell>
    <header class="flex flex-wrap items-end justify-between gap-gutter-md">
      <div class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">Staff roster &amp; duties</span>
        <h1 class="font-headline text-headline-lg uppercase">Weekly shift schedule</h1>
      </div>
      <div class="flex flex-wrap items-center gap-gutter-sm">
        <div class="min-h-[44px] rounded-full bg-dark-surface-container border border-dark-outline-variant flex items-center">
          <button type="button" aria-label="Previous week" class="w-11 h-11 flex items-center justify-center" @click="shiftWeek(-1)"><span class="material-symbols-outlined" aria-hidden="true">chevron_left</span></button>
          <span class="px-gutter-sm font-label text-label-md tabular-nums">{{ range }}</span>
          <button type="button" aria-label="Next week" class="w-11 h-11 flex items-center justify-center" @click="shiftWeek(1)"><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></button>
        </div>
        <a :href="csvHref" download class="min-h-[44px] px-gutter-md rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md flex items-center gap-gutter-xs">
          <span class="material-symbols-outlined" aria-hidden="true">download</span> Export Payroll CSV
        </a>
        <button type="button" class="min-h-[44px] px-gutter-md rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md flex items-center gap-gutter-xs" @click="modal = { shift: null, date: data?.today ?? '' }">
          <span class="material-symbols-outlined" aria-hidden="true">add</span> Assign Shift
        </button>
      </div>
    </header>

    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>

    <!-- Weekly grid -->
    <section v-if="data" class="rounded-xl bg-dark-surface-container-low border border-dark-outline-variant overflow-x-auto" aria-label="Weekly roster">
      <table class="w-full border-collapse min-w-[900px]">
        <thead>
          <tr class="bg-dark-surface-container text-left">
            <th class="p-gutter-md font-label text-label-sm text-dark-on-surface-variant uppercase w-[160px]">Staff member</th>
            <th v-for="d in data.days" :key="d" class="p-gutter-md font-label text-label-sm uppercase text-center" :class="d === data.today ? 'text-brand-yellow bg-dark-surface-container-high' : 'text-dark-on-surface-variant'">
              {{ dayHeader(d) }}<span v-if="d === data.today"> · Today</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in rows" :key="p.id" class="border-t border-dark-outline-variant">
            <th scope="row" class="p-gutter-md text-left align-top">
              <div class="font-title text-title-md">{{ p.displayName }}</div>
              <div class="font-body text-body-sm text-dark-on-surface-variant capitalize">{{ p.role.toLowerCase() }}</div>
            </th>
            <td v-for="d in data.days" :key="d" class="p-gutter-xs align-top" :class="d === data.today ? 'bg-dark-surface-container-high/40' : ''">
              <button
                v-if="cell(p.id, d)"
                type="button"
                class="w-full min-h-[76px] p-gutter-sm rounded-lg text-left flex flex-col gap-gutter-xs border transition-colors hover:border-brand-yellow"
                :class="cell(p.id, d)!.isHeadShift ? 'border-brand-yellow bg-dark-surface-container' : 'border-dark-outline-variant bg-dark-surface-container'"
                @click="modal = { shift: cell(p.id, d), date: d }"
              >
                <span v-if="cell(p.id, d)!.isHeadShift" class="self-start inline-flex items-center gap-1 px-gutter-sm rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-sm uppercase">
                  <span class="material-symbols-outlined" style="font-size: 12px" aria-hidden="true">star</span> HeadShift
                </span>
                <span class="font-label text-label-md tabular-nums text-brand-yellow">{{ cell(p.id, d)!.start }}–{{ cell(p.id, d)!.end }}</span>
                <span class="font-body text-body-sm text-dark-on-surface-variant">{{ DUTY_LABEL[cell(p.id, d)!.duty] }}</span>
              </button>
              <button v-else type="button" class="w-full min-h-[76px] rounded-lg flex items-center justify-center text-dark-outline font-label text-label-sm uppercase hover:text-brand-yellow" :aria-label="`Assign ${p.displayName} on ${d}`" @click="modal = { shift: null, staffId: p.id, date: d }">Off</button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
    <p v-else-if="!error" class="text-dark-on-surface-variant">Loading roster…</p>

    <!-- Today's verification status -->
    <section v-if="data" class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="Today's clock-in verification">
      <div class="flex items-end justify-between gap-gutter-md">
        <div class="flex flex-col">
          <span class="font-label text-label-sm text-brand-yellow uppercase">Live attendance</span>
          <h2 class="font-headline text-headline-md uppercase">Today's clock-in verification status</h2>
        </div>
        <span class="font-label text-label-sm text-dark-on-surface-variant tabular-nums">{{ todayRoster.length }} scheduled today</span>
      </div>
      <p v-if="!todayRoster.length" class="text-dark-on-surface-variant">Nobody is scheduled today.</p>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-gutter-md">
        <article v-for="s in todayRoster" :key="s.id" class="p-gutter-md rounded-lg bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm">
          <div class="flex items-start justify-between gap-gutter-sm">
            <span class="font-title text-title-md">{{ s.staffName }}</span>
            <StatusBadge :tone="attendanceBadge(s).tone">{{ attendanceBadge(s).label }}</StatusBadge>
          </div>
          <div class="flex items-center justify-between gap-gutter-sm font-body text-body-sm text-dark-on-surface-variant">
            <span>{{ DUTY_LABEL[s.duty] }}<template v-if="s.isHeadShift"> + HeadShift</template></span>
            <span class="tabular-nums text-brand-yellow">
              <template v-if="s.attendance">{{ timeOf(s.attendance.clockInAt) }} BKK</template>
              <template v-else>from {{ s.start }}</template>
            </span>
          </div>
          <StatusBadge v-if="s.attendance?.late" tone="danger">Late</StatusBadge>
        </article>
      </div>
    </section>

    <ShiftModal
      v-if="modal && data"
      :staff="data.staff"
      :shift="modal.shift"
      :preset-staff-id="modal.staffId"
      :preset-date="modal.date"
      @close="modal = null"
      @saved="onSaved"
    />
  </DesktopShell>
</template>
