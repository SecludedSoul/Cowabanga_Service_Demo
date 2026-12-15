<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import BrandLogo from '@/components/BrandLogo.vue';
import { bangkokClock } from '@/lib/format';
import { signOutAndLeave } from '@/lib/session';
import { LIFF_MOCK, MOCK_STAFF, useAuthStore } from '@/stores/auth';

defineProps<{ live?: boolean }>();
const emit = defineEmits<{ 'user-switched': [] }>();

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const clock = ref(bangkokClock());
let timer: number | undefined;
onMounted(() => (timer = window.setInterval(() => (clock.value = bangkokClock()), 15_000)));
onBeforeUnmount(() => window.clearInterval(timer));

const tabs = [
  { to: '/liff/orders', label: 'Orders', icon: 'skillet' },
  { to: '/liff/clock-in', label: 'Clock-In', icon: 'schedule' },
  { to: '/liff/stock', label: 'Stock', icon: 'inventory_2' },
];
// Only show tabs this user's role may open (the router guard enforces it regardless).
const visibleTabs = computed(() =>
  tabs.filter((t) => {
    const allowed = router.resolve(t.to).meta.allowedRoles;
    return !allowed || (auth.user && allowed.includes(auth.user.role));
  }),
);

const signOut = () => signOutAndLeave(router);
const ROLE_LABEL: Record<string, string> = { STAFF: 'Staff', MANAGER: 'Manager', OWNER: 'Owner', ADMIN: 'Admin', CASHIER: 'Counter' };

const switching = ref(false);
async function switchTo(lineUserId: string) {
  switching.value = true;
  try {
    await auth.loginAsMockStaff(lineUserId);
    emit('user-switched');
  } finally {
    switching.value = false;
  }
}
const currentLineStaff = computed(() => MOCK_STAFF.find((s) => s.label === auth.user?.displayName)?.lineUserId);
</script>

<template>
  <div class="min-h-screen flex flex-col">
    <header class="sticky top-0 z-40 bg-dark-surface-container-lowest border-b border-dark-outline-variant px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
      <div class="flex items-center gap-gutter-sm">
        <BrandLogo height-class="h-7" />
        <span class="font-label text-label-sm text-brand-yellow uppercase">LIFF Staff</span>
      </div>
      <div class="flex items-center gap-gutter-xs">
        <div class="px-gutter-sm py-gutter-xs rounded-full bg-dark-surface-container border border-dark-outline-variant flex items-center gap-gutter-xs">
          <span class="w-2 h-2 rounded-full shrink-0" :class="live === false ? 'bg-warning' : 'bg-success'" aria-hidden="true"></span>
          <span class="font-label text-label-sm tabular-nums">{{ clock }} BKK</span>
        </div>
        <button type="button" class="w-12 h-12 shrink-0 rounded-full border border-dark-outline-variant hover:border-brand-yellow flex items-center justify-center" :aria-label="`Sign out ${auth.user?.displayName ?? ''}`.trim()" title="Sign out" @click="signOut">
          <span class="material-symbols-outlined" aria-hidden="true">logout</span>
        </button>
      </div>
    </header>

    <!-- Who is signed in (a staff member who opens the app from LINE otherwise never sees which account it is) -->
    <div v-if="auth.user" class="px-gutter-md py-gutter-xs bg-dark-surface-container-low border-b border-dark-outline-variant flex items-center gap-gutter-sm min-w-0" data-testid="who-am-i">
      <span class="material-symbols-outlined text-brand-yellow shrink-0" aria-hidden="true">person</span>
      <span class="font-title text-title-md truncate">{{ auth.user.displayName }}</span>
      <span class="shrink-0 px-gutter-sm py-[2px] rounded-full border border-dark-outline-variant font-label text-label-sm text-dark-on-surface-variant uppercase">{{ ROLE_LABEL[auth.user.role] ?? auth.user.role }}</span>
    </div>

    <!-- Dev-only staff switcher (VITE_LIFF_MOCK=true) -->
    <div v-if="LIFF_MOCK" class="px-gutter-md py-gutter-xs bg-dark-surface-container-low border-b border-dashed border-dark-gold-border flex items-center gap-gutter-xs overflow-x-auto">
      <span class="font-label text-label-sm text-dark-on-surface-variant uppercase shrink-0">Mock LIFF</span>
      <button
        v-for="s in MOCK_STAFF"
        :key="s.lineUserId"
        type="button"
        :disabled="switching"
        class="min-h-[40px] px-gutter-md rounded-full font-label text-label-sm whitespace-nowrap border transition-colors"
        :class="currentLineStaff === s.lineUserId ? 'border-brand-yellow text-brand-yellow' : 'border-dark-outline-variant text-dark-on-surface-variant'"
        @click="switchTo(s.lineUserId)"
      >
        {{ s.label }}
      </button>
    </div>

    <main class="flex-1 bg-dark-surface px-gutter-md py-gutter-lg pb-28 flex flex-col gap-gutter-md">
      <slot />
    </main>

    <nav aria-label="LIFF Staff Navigation" class="fixed bottom-0 inset-x-0 z-40 bg-dark-surface-container-lowest border-t border-dark-outline-variant px-gutter-md py-gutter-sm pb-[max(8px,env(safe-area-inset-bottom))] flex gap-gutter-sm">
      <RouterLink
        v-for="t in visibleTabs"
        :key="t.to"
        :to="t.to"
        class="flex-1 min-h-[48px] rounded-full flex items-center justify-center gap-gutter-xs font-label text-label-md transition-colors"
        :class="route.path === t.to ? 'bg-brand-yellow text-on-brand-yellow' : 'text-dark-on-surface-variant hover:text-dark-on-surface'"
      >
        <span class="material-symbols-outlined" aria-hidden="true">{{ t.icon }}</span>
        {{ t.label }}
      </RouterLink>
    </nav>
  </div>
</template>
