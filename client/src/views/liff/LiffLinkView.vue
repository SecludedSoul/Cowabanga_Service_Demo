<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BrandLogo from '@/components/BrandLogo.vue';
import { api, ApiError } from '@/lib/api';
import { describePage, forgetLoads, LOOP_AT, registerLoad } from '@/lib/linkLoop';
import { homeFor } from '@/router';
import { isMobileOutsideLine, LIFF_MOCK, lineAppUrl, LinkStepError, useAuthStore } from '@/stores/auth';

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
const info = ref('');
// The message from starting LINE when the page opened (for example after coming back from the LINE sign-in). Kept on screen: the next tap must not wipe it.
const startError = ref('');
// A phone browser that is not the LINE app: the link must be opened inside LINE (see isMobileOutsideLine)
const outsideLine = ref(false);
const openInLine = computed(() => lineAppUrl(`/liff/link?token=${encodeURIComponent(token.value)}`));
// true when this page has loaded again and again within a minute: LINE is then not started (see lib/linkLoop.ts)
const halted = ref(false); // (the error text carries the details; no button is shown in this state)

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server');

onMounted(async () => {
  const loads = registerLoad();
  if (!LIFF_MOCK && loads >= LOOP_AT) {
    halted.value = true;
    loading.value = false;
    forgetLoads(); // so that the next try, after reading this, starts fresh
    error.value = `This page kept reloading by itself, so it was stopped. Close it and open the invite link from your LINE chat. If it happens again, tell your admin and show them this line: ${describePage(loads)}`;
    return;
  }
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
  if (!who.value) return;
  if (!LIFF_MOCK && isMobileOutsideLine()) {
    // Do not start LINE sign-in here: it is what made the page reload again and again on Android.
    outsideLine.value = true;
    return;
  }
  // Start LINE now. If the person has just come back from the LINE sign-in they asked for with the button, finish the link
  // without making them tap again (they already confirmed it is them).
  try {
    const { returnedSignedIn } = await auth.prepareLiff(token.value);
    if (returnedSignedIn) await link();
  } catch (e) {
    startError.value = e instanceof LinkStepError ? e.message : message(e);
  }
});

async function link() {
  busy.value = true;
  error.value = '';
  info.value = '';
  try {
    const result = await auth.linkLine(token.value);
    if (result === 'redirecting') {
      // Keep the button locked and say what is happening: the page is about to leave for the LINE sign-in.
      info.value = 'Opening the LINE sign-in… You will come back to this page and the link finishes by itself.';
      return;
    }
    if (auth.user) await router.replace(homeFor(auth.user.role));
  } catch (e) {
    console.error('LINE link failed', e);
    if (e instanceof ApiError) error.value = `${e.message} (code ${e.status})`;
    else if (e instanceof LinkStepError) error.value = e.message;
    else error.value = `Could not link your LINE account (${e instanceof Error ? e.message : 'unknown error'}). Please try again, or tell your admin.`;
  } finally {
    if (!info.value) busy.value = false;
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
        <div v-if="outsideLine" class="flex flex-col gap-gutter-sm text-center">
          <p role="alert" class="text-warning font-label text-label-md">This page is open in a browser, not in the LINE app. Open the invite link inside LINE to link your account.</p>
          <a v-if="openInLine" :href="openInLine" class="min-h-[52px] inline-flex items-center justify-center rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md uppercase">Open in the LINE app</a>
          <p class="font-body text-body-sm text-dark-on-surface-variant">If it does not open, go back to your LINE chat and tap the invite link there. If your phone keeps opening links in a browser, change LINE's setting for opening links to LINE's own browser.</p>
        </div>
        <p v-if="error" role="alert" class="text-danger font-label text-label-md text-center break-words">{{ error }}</p>
        <p v-if="startError" role="alert" class="text-danger font-label text-label-md text-center break-words">{{ startError }}</p>
        <p v-if="info" role="status" class="text-brand-yellow font-label text-label-md text-center">{{ info }}</p>
        <button v-if="!outsideLine" type="button" :disabled="busy" class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-md uppercase disabled:opacity-60" @click="link">
          {{ busy ? 'Linking…' : `Yes, this is me: link my LINE` }}
        </button>
        <p class="font-body text-body-sm text-dark-on-surface-variant text-center">Not {{ who.displayName }}? Close this page and tell your manager.</p>
      </template>

      <template v-else>
        <p role="alert" class="text-danger font-label text-label-md text-center break-words">{{ error }}</p>
        <p class="font-body text-body-sm text-dark-on-surface-variant text-center">Ask your manager or admin to send you a new invite link.</p>
      </template>
    </section>
  </main>
</template>
