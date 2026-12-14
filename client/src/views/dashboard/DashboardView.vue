<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import DesktopShell from '@/components/DesktopShell.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { api, ApiError } from '@/lib/api';
import { formatTHB, formatTHBLong } from '@/lib/format';
import { TYPE_LABEL } from '@/lib/types';
import type { DashboardSummary } from '@/lib/types';
import TodayOrders from '@/components/TodayOrders.vue';
import PaymentMixChart from './PaymentMixChart.vue';

const data = ref<DashboardSummary | null>(null);
const error = ref('');
let poll: number | undefined;

async function load() {
  try {
    data.value = await api<DashboardSummary>('/dashboard/summary');
    error.value = '';
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not reach the server';
  }
}

const nowLabel = computed(() => {
  const d = data.value ? new Date(data.value.generatedAt) : new Date();
  return (
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(d) +
    ' · ' +
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) +
    ' BKK'
  );
});
const feedTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

const FEED_BADGE: Record<string, { tone: 'success' | 'danger' | 'warning' | 'neutral'; label: string }> = {
  SHIFT_VERIFY: { tone: 'success', label: 'Clock-in verified' },
  SHIFT_REJECT: { tone: 'danger', label: 'Clock-in rejected' },
  VOID_ORDER: { tone: 'danger', label: 'Void' },
  MANUAL_STOCK_ADJUST: { tone: 'warning', label: 'Stock adj' },
  MENU_UPDATE: { tone: 'neutral', label: 'Menu' },
  RECIPE_UPDATE: { tone: 'neutral', label: 'Recipe' },
};

const k = computed(() => data.value?.kpis);
const maxQty = computed(() => Math.max(1, ...(data.value?.topPizzas.map((p) => p.quantity) ?? [1])));

onMounted(() => {
  void load();
  poll = window.setInterval(load, 15_000);
});
onBeforeUnmount(() => window.clearInterval(poll));
</script>

<template>
  <DesktopShell>
    <header class="flex flex-wrap items-end justify-between gap-gutter-md">
      <div class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">Owner overview</span>
        <h1 class="font-headline text-headline-lg uppercase">Daily operations command</h1>
      </div>
      <div class="flex flex-wrap items-center gap-gutter-sm">
        <span class="min-h-[44px] px-gutter-md rounded-full bg-dark-surface-container border border-dark-outline-variant flex items-center gap-gutter-xs font-label text-label-md tabular-nums">
          <span class="material-symbols-outlined text-brand-yellow" aria-hidden="true">schedule</span>{{ nowLabel }}
        </span>
        <a href="/api/dashboard/daily.csv" download class="min-h-[44px] px-gutter-md rounded-full border border-brand-yellow text-brand-yellow font-label text-label-md flex items-center gap-gutter-xs">
          <span class="material-symbols-outlined" aria-hidden="true">download</span> Export Daily CSV
        </a>
      </div>
    </header>

    <p v-if="error" role="alert" class="p-gutter-sm rounded-lg bg-danger text-on-danger font-label text-label-md">{{ error }}</p>
    <p v-if="!data && !error" class="text-dark-on-surface-variant">Loading…</p>

    <template v-if="data && k">
      <!-- KPI row -->
      <section class="grid grid-cols-4 gap-gutter-md" aria-label="Key numbers">
        <article class="p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Today's total sales</span>
          <span class="font-headline text-display tabular-nums text-brand-yellow" style="font-size: 44px; line-height: 48px">{{ formatTHBLong(k.salesToday) }}</span>
          <StatusBadge v-if="k.vsLastWeekPct !== null" :tone="k.vsLastWeekPct >= 0 ? 'success' : 'danger'">
            {{ k.vsLastWeekPct >= 0 ? '+' : '' }}{{ k.vsLastWeekPct }}% {{ k.vsLastWeekLabel }}
          </StatusBadge>
          <span v-else class="font-body text-body-sm text-dark-on-surface-variant">{{ k.vsLastWeekLabel }}: no data</span>
        </article>
        <article class="p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Total orders</span>
          <span class="font-headline tabular-nums text-brand-yellow" style="font-size: 44px; line-height: 48px">{{ k.totalOrders }}</span>
          <span class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">Avg ticket {{ formatTHBLong(k.avgTicket) }}</span>
        </article>
        <article class="p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm">
          <div class="flex items-center justify-between">
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Stock &amp; expiry alerts</span>
            <StatusBadge v-if="k.alertCount" tone="warning">Action</StatusBadge>
          </div>
          <span class="font-headline tabular-nums text-brand-yellow" style="font-size: 44px; line-height: 48px">{{ k.alertCount }}</span>
          <div class="flex gap-gutter-xs">
            <StatusBadge tone="warning">{{ k.expiringCount }} expiring</StatusBadge>
            <StatusBadge tone="danger">{{ k.lowStockCount }} low</StatusBadge>
          </div>
        </article>
        <article class="p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-gutter-sm">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Active staff on shift</span>
          <span class="font-headline tabular-nums text-brand-yellow" style="font-size: 44px; line-height: 48px">{{ data.staff.verified }} / {{ data.staff.scheduled }}</span>
          <StatusBadge v-if="data.staff.pending" tone="warning">{{ data.staff.pending }} pending approval</StatusBadge>
          <StatusBadge v-else-if="data.staff.scheduled && data.staff.verified === data.staff.scheduled" tone="success">All clock-ins verified</StatusBadge>
          <span v-else class="font-body text-body-sm text-dark-on-surface-variant">{{ data.staff.scheduled - data.staff.clockedIn }} not clocked in yet</span>
        </article>
      </section>

      <!-- Payment mix + top pizzas -->
      <section class="grid grid-cols-[3fr_2fr] gap-gutter-md">
        <article class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md">
          <div class="flex items-end justify-between">
            <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Payment mix</span><h2 class="font-headline text-headline-md uppercase">Sales by payment method</h2></div>
            <span class="font-label text-label-md tabular-nums text-dark-on-surface-variant">{{ formatTHBLong(k.salesToday) }} total</span>
          </div>
          <PaymentMixChart :mix="data.paymentMix" :delivery-breakdown="data.deliveryBreakdown" />
        </article>

        <article class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md">
          <div class="flex items-end justify-between">
            <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Menu velocity</span><h2 class="font-headline text-headline-md uppercase">Top selling pizzas</h2></div>
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Today</span>
          </div>
          <p v-if="!data.topPizzas.length" class="text-dark-on-surface-variant">No pizzas sold yet today.</p>
          <ol class="flex flex-col gap-gutter-sm">
            <li v-for="(p, i) in data.topPizzas" :key="p.name" class="p-gutter-sm rounded-lg bg-dark-surface-container border border-dark-outline-variant flex items-center gap-gutter-md">
              <span class="w-8 h-8 rounded-full flex items-center justify-center font-label text-label-md shrink-0" :class="i === 0 ? 'bg-brand-yellow text-on-brand-yellow' : 'bg-dark-surface-container-high'">{{ i + 1 }}</span>
              <div class="flex-1 min-w-0">
                <div class="font-title text-title-md truncate">{{ p.name }}</div>
                <div class="h-1 mt-1 rounded-full bg-dark-surface-container-high"><div class="h-1 rounded-full bg-brand-yellow" :style="{ width: (p.quantity / maxQty) * 100 + '%' }"></div></div>
                <div class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">{{ p.quantity }} {{ p.quantity === 1 ? 'pie' : 'pies' }} sold</div>
              </div>
              <span class="font-title text-title-lg tabular-nums" :class="i === 0 ? 'text-brand-yellow' : ''">{{ formatTHB(p.revenue) }}</span>
            </li>
          </ol>
        </article>
      </section>

      <!-- Inventory + audit -->
      <section class="grid grid-cols-2 gap-gutter-md">
        <article class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md">
          <div class="flex items-end justify-between">
            <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Inventory health</span><h2 class="font-headline text-headline-md uppercase">Inventory &amp; shelf-life alerts</h2></div>
            <span class="font-label text-label-sm text-dark-on-surface-variant">{{ k.alertCount }} active alerts</span>
          </div>
          <p v-if="!data.alerts.length" class="text-dark-on-surface-variant">All stock levels and shelf lives look healthy.</p>
          <table v-else class="w-full text-left">
            <thead>
              <tr class="font-label text-label-sm text-dark-on-surface-variant uppercase"><th class="pb-gutter-sm">Ingredient</th><th class="pb-gutter-sm">Stock / shelf-life</th><th class="pb-gutter-sm text-right">Status</th></tr>
            </thead>
            <tbody>
              <tr v-for="a in data.alerts" :key="a.ingredient + a.kind" class="border-t border-dark-outline-variant">
                <td class="py-gutter-sm font-title text-title-md pr-gutter-sm">{{ a.ingredient }} <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">{{ TYPE_LABEL[a.type] }}</span></td>
                <td class="py-gutter-sm font-body text-body-sm text-dark-on-surface-variant tabular-nums">
                  <template v-if="a.kind === 'EXPIRING'">{{ a.onHand }} {{ a.unit }} · {{ a.daysLeft! <= 0 ? 'expires today' : a.daysLeft === 1 ? 'exp tomorrow' : `exp in ${a.daysLeft} days` }}</template>
                  <template v-else>{{ a.onHand }} {{ a.unit }} left (min {{ a.threshold }})</template>
                </td>
                <td class="py-gutter-sm text-right"><StatusBadge :tone="a.kind === 'EXPIRING' ? 'warning' : 'danger'">{{ a.kind === 'EXPIRING' ? 'Expiring soon' : 'Low stock' }}</StatusBadge></td>
              </tr>
            </tbody>
          </table>
        </article>

        <article class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md">
          <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Security &amp; shift log</span><h2 class="font-headline text-headline-md uppercase">Attendance &amp; audit feed</h2></div>
          <p v-if="!data.feed.length" class="text-dark-on-surface-variant">Nothing logged yet.</p>
          <ul class="flex flex-col gap-gutter-sm max-h-[360px] overflow-y-auto">
            <li v-for="f in data.feed" :key="f.id" class="p-gutter-sm rounded-lg bg-dark-surface-container border border-dark-outline-variant flex items-center justify-between gap-gutter-sm">
              <div class="min-w-0">
                <div class="font-title text-title-md truncate">{{ f.title }}</div>
                <div class="font-body text-body-sm text-dark-on-surface-variant truncate">{{ f.detail }}</div>
              </div>
              <div class="flex flex-col items-end gap-gutter-xs shrink-0">
                <StatusBadge :tone="FEED_BADGE[f.action]?.tone ?? 'neutral'">{{ FEED_BADGE[f.action]?.label ?? f.action }}</StatusBadge>
                <span class="font-body text-body-sm text-dark-on-surface-variant tabular-nums">{{ feedTime(f.createdAt) }}</span>
              </div>
            </li>
          </ul>
        </article>
      </section>

      <!-- Today's orders: where a mistaken order is voided -->
      <section class="p-gutter-lg rounded-xl bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-gutter-md" aria-label="Today's orders">
        <div class="flex flex-col"><span class="font-label text-label-sm text-brand-yellow uppercase">Corrections</span><h2 class="font-headline text-headline-md uppercase">Today's orders</h2></div>
        <p class="font-body text-body-sm text-dark-on-surface-variant">Void an order that should never have been rung up. It leaves today's sales and stays in the records with your name and reason.</p>
        <TodayOrders :refresh-key="data.generatedAt" @voided="load" />
      </section>
    </template>
  </DesktopShell>
</template>
