<script setup lang="ts">
import { computed } from 'vue';
import { Bar } from 'vue-chartjs';
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip } from 'chart.js';
import { formatTHBLong } from '@/lib/format';
import type { SingleMethod } from '@/lib/types';

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip);

const props = defineProps<{
  mix: Array<{ method: SingleMethod; amount: number; orders: number }>;
  /** Delivery sales per platform, shown as indented lines under the Delivery row. */
  deliveryBreakdown?: Array<{ platform: string | null; label: string; amount: number; orders: number }>;
}>();

// Fixed slot per method (never reordered or repainted when a method has 0 sales).
// Brand hues tuned for the dark card and checked with the dataviz palette validator:
// #FFD000 (brand yellow) / #2BB3B3 (deep teal, lifted) / #B59A3E (olive gold, lifted) / #A78BFA (violet, for Delivery).
// Only the lightness-band check flags #FFD000 itself; values are labelled directly + a table below.
const META: Record<SingleMethod, { label: string; color: string }> = {
  PROMPTPAY: { label: 'PromptPay QR', color: '#FFD000' },
  CARD: { label: 'Credit / Debit Card', color: '#2BB3B3' },
  CASH: { label: 'Cash Counter', color: '#B59A3E' },
  DELIVERY: { label: 'Delivery', color: '#A78BFA' },
};
const SURFACE = '#222222';

const total = computed(() => props.mix.reduce((s, m) => s + m.amount, 0));
const rows = computed(() =>
  props.mix.map((m) => ({ ...m, ...META[m.method], pct: total.value ? Math.round((m.amount / total.value) * 100) : 0 })),
);

const data = computed(() => ({
  labels: ['Today'],
  datasets: rows.value.map((r) => ({
    label: r.label,
    data: [r.amount],
    backgroundColor: r.color,
    borderColor: SURFACE, // 2px surface gap between stacked segments
    borderWidth: 2,
    borderRadius: 4,
    borderSkipped: false,
  })),
}));

const options = computed(() => ({
  indexAxis: 'y' as const,
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: 200 },
  scales: { x: { stacked: true, display: false, min: 0 }, y: { stacked: true, display: false } },
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: '#2e2e2e',
      borderColor: '#3a3528',
      borderWidth: 1,
      titleColor: '#faf8f2',
      bodyColor: '#faf8f2',
      displayColors: true,
      callbacks: {
        title: () => 'Sales by payment method',
        label: (ctx: { dataset: { label?: string }; parsed: { x: number | null } }) => {
          const v = ctx.parsed.x ?? 0;
          const pct = total.value ? Math.round((v / total.value) * 100) : 0;
          return ` ${ctx.dataset.label}: ${formatTHBLong(v)} (${pct}%)`;
        },
      },
    },
  },
}));
</script>

<template>
  <div class="flex flex-col gap-gutter-lg">
    <div v-if="total > 0" class="h-16" role="img" :aria-label="`Sales by payment method, total ${formatTHBLong(total)}`">
      <Bar :data="data" :options="options" />
    </div>
    <p v-else class="h-16 flex items-center text-dark-on-surface-variant">No paid sales yet today.</p>

    <!-- Direct labels + data table: identity never relies on colour alone -->
    <table class="w-full text-left">
      <caption class="sr-only">Sales by payment method today</caption>
      <thead class="sr-only"><tr><th>Method</th><th>Orders</th><th>Amount</th><th>Share</th></tr></thead>
      <tbody>
        <template v-for="r in rows" :key="r.method">
        <tr>
          <td class="py-gutter-xs pr-gutter-md">
            <span class="inline-flex items-center gap-gutter-sm font-body text-body-md">
              <span class="w-3 h-3 rounded-full shrink-0" :style="{ background: r.color }" aria-hidden="true"></span>{{ r.label }}
            </span>
          </td>
          <td class="py-gutter-xs pr-gutter-md font-body text-body-sm text-dark-on-surface-variant tabular-nums text-right whitespace-nowrap">{{ r.orders }} {{ r.orders === 1 ? 'order' : 'orders' }}</td>
          <td class="py-gutter-xs font-title text-title-md tabular-nums text-right">{{ formatTHBLong(r.amount) }} <span class="text-dark-on-surface-variant">({{ r.pct }}%)</span></td>
        </tr>
        <!-- Delivery split by platform (Grab / LINE MAN / ShopeeFood) -->
        <template v-if="r.method === 'DELIVERY' && r.orders > 0">
          <tr v-for="d in deliveryBreakdown ?? []" :key="d.platform ?? 'none'">
            <td class="py-gutter-xs pl-gutter-lg pr-gutter-md font-body text-body-sm text-dark-on-surface-variant">↳ {{ d.label }}</td>
            <td class="py-gutter-xs pr-gutter-md font-body text-body-sm text-dark-on-surface-variant tabular-nums text-right whitespace-nowrap">{{ d.orders }} {{ d.orders === 1 ? 'order' : 'orders' }}</td>
            <td class="py-gutter-xs font-body text-body-md text-dark-on-surface-variant tabular-nums text-right">{{ formatTHBLong(d.amount) }}</td>
          </tr>
        </template>
        </template>
      </tbody>
    </table>
  </div>
</template>
