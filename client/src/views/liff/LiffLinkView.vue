<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BrandLogo from '@/components/BrandLogo.vue';
import { api, ApiError } from '@/lib/api';
import { homeFor } from '@/router';
import { LIFF_MOCK, useAuthStore } from '@/stores/auth';

/**
 * Opened from the invite link an admin sends to a staff member (Admin > Staff & LINE > Invite).
 * It shows whose account the link is for and, on a tap, links this phone's LINE account to it and signs the person in.
 * After that, opening any /liff page in LINE signs them in by itself.
 */
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const token = computed(() => (typeof route.query.token === 'string' ? route.query.token : ''));
const who = ref<{ displayName: string; role: string } | null>(null);
const loading = ref(true);
const busy = ref(false);
const error = ref('');

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

onMounted(async () => {
  if (!token.value) {
    error.value = 'This page needs the invite link your manager sent you.';
    loading.value = false;
    return;
  }
  try {
    who.value = await api<{ displayName: string; role: string }>('/auth/liff/link/check', { body: { token: token.value } });
  } catch (e) {
    error.value = message(e);
  } finally {
    loading.value = false;
  }
});

async function link() {
  busy.value = true;
  error.value = '';
  try {
    const done = await auth.linkLine(token.value);
    if (done && auth.user) await router.replace(homeFor(auth.user.role));
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Could not link your LINE account. Please try again.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="min-h-screen flex items-center justify-center p-gutter-md">
    <section class="w-full max-w-sm flex flex-col gap-gutter-lg p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border">
      <div class="flex flex-col items-center gap-gutter-sm text-center">
        <BrandLogo height-class="h-14" />
        <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">Link your LINE</span>
      </div>

      <p v-if="loading" class="text-center text-dark-on-surface-variant">Checking your invite…</p>

      <template v-else-if="who">
        <div class="flex flex-col gap-gutter-xs text-center">
          <p class="font-body text-body-md text-dark-on-surface-variant">This invite is for</p>
          <h1 class="font-headline text-headline-md uppercase">{{ who.displayName }}</h1>
          <p class="font-body text-body-sm text-dark-on-surface-variant">Tap the button to link this LINE account to your Cowabunga staff account. You will get new-order alerts here and be signed in automatically next time.</p>
        </div>
        <p v-if="LIFF_MOCK" class="font-body text-body-sm text-warning text-center">Demo mode: no real LINE account is used.</p>
        <p v-if="error" role="alert" class="text-danger font-label text-label-md text-center">{{ error }}</p>
        <button type="button" :disabled="busy" class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md uppercase disabled:opacity-60" @click="link">
          {{ busy ? 'Linking…' : `Yes, this is me: link my LINE` }}
        </button>
        <p class="font-body text-body-sm text-dark-on-surface-variant text-center">Not {{ who.displayName }}? Close this page and tell your manager.</p>
      </template>

      <template v-else>
        <p role="alert" class="text-danger font-label text-label-md text-center">{{ error }}</p>
        <p class="font-body text-body-sm text-dark-on-surface-variant text-center">Ask your manager or admin to send you a new invite link.</p>
      </template>
    </section>
  </main>
</template>
