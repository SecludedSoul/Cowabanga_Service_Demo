<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BrandLogo from '@/components/BrandLogo.vue';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { homeFor } from '@/router';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const username = ref('');
const password = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  error.value = '';
  busy.value = true;
  try {
    await auth.login(username.value.trim(), password.value);
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '';
    // The guard bounces to the role's home if the redirect target isn't allowed.
    await router.replace(redirect.startsWith('/') ? redirect : homeFor(auth.user!.role));
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Could not reach the server';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="min-h-screen flex items-center justify-center p-gutter-md">
    <form
      class="w-full max-w-sm flex flex-col gap-gutter-lg p-gutter-lg rounded-xl bg-dark-surface-container border border-dark-gold-border"
      @submit.prevent="submit"
    >
      <div class="flex flex-col items-center gap-gutter-sm text-center">
        <BrandLogo height-class="h-14" />
        <span class="font-label text-label-sm text-brand-yellow uppercase tracking-wider">Staff Sign-in</span>
        <h1 class="font-headline text-headline-md uppercase">Hot Slices. Bangkok Nights.</h1>
      </div>

      <label class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Username</span>
        <input
          v-model="username"
          autocomplete="username"
          autocapitalize="none"
          required
          class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none"
        />
      </label>
      <label class="flex flex-col gap-gutter-xs">
        <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Password</span>
        <input
          v-model="password"
          type="password"
          autocomplete="current-password"
          required
          class="min-h-[48px] px-gutter-md rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none"
        />
      </label>

      <p v-if="error" role="alert" class="text-danger font-label text-label-md">{{ error }}</p>

      <button
        type="submit"
        :disabled="busy"
        class="min-h-[52px] rounded-full bg-brand-yellow text-on-brand-yellow font-label text-label-lg disabled:opacity-60 active:scale-95 transition"
      >
        {{ busy ? 'Signing in…' : 'Sign in' }}
      </button>
    </form>
  </main>
</template>
