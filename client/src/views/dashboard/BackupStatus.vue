<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '@/lib/api';

interface Backup {
  state: 'ok' | 'stale' | 'none' | 'unknown' | 'off';
  finishedAt: string | null;
  copies: number | null;
  orders: number | null;
}
const backup = ref<Backup | null>(null);
let timer: number | undefined;
async function load() {
  // A failed request keeps the last answer: the dashboard itself already says when the server cannot be reached.
  backup.value = await api<Backup>('/dashboard/backup').catch(() => backup.value);
}
onMounted(() => {
  void load();
  timer = window.setInterval(load, 10 * 60_000);
});
onBeforeUnmount(() => window.clearInterval(timer));

const when = computed(() =>
  backup.value?.finishedAt
    ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(backup.value.finishedAt))
    : '',
);
</script>

<template>
  <template v-if="backup && backup.state !== 'off'">
    <p v-if="backup.state === 'stale'" role="alert" class="p-gutter-md rounded-xl bg-dark-surface-container border border-danger font-label text-label-md flex items-start gap-gutter-sm">
      <span class="material-symbols-outlined text-danger" aria-hidden="true">warning</span>
      <span class="flex flex-col"><span class="text-danger">Database backup is overdue</span><span class="font-body text-body-sm text-dark-on-surface-variant">The last good backup was {{ when }}. It should run every day at 04:00. The shop can keep working: tell the person who looks after the system.</span></span>
    </p>
    <p v-else class="font-body text-body-sm text-dark-on-surface-variant flex items-center gap-gutter-xs" role="status">
      <span class="material-symbols-outlined" :class="backup.state === 'ok' ? 'text-success' : 'text-warning'" aria-hidden="true">{{ backup.state === 'ok' ? 'cloud_done' : 'cloud_off' }}</span>
      <template v-if="backup.state === 'ok'">Last backup {{ when }} · {{ backup.orders }} orders · {{ backup.copies }} {{ backup.copies === 1 ? 'copy' : 'copies' }} kept</template>
      <template v-else-if="backup.state === 'none'">No database backup recorded yet: the first one appears after 04:00</template>
      <template v-else>The backup status could not be read just now</template>
    </p>
  </template>
</template>
