<script setup lang="ts">
import { RouterView } from 'vue-router';
import { useAppUpdate } from '@/lib/appUpdate';

const { updateReady, reload } = useAppUpdate();
</script>

<template>
  <RouterView />
  <!-- A new version was deployed while this screen stayed open -->
  <div v-if="updateReady" role="status" class="fixed bottom-gutter-md left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100vw-2rem)] px-gutter-md py-gutter-sm rounded-full bg-brand-yellow text-on-brand-yellow shadow-lg flex items-center gap-gutter-sm">
    <span class="font-label text-label-md">A new version is ready.</span>
    <button type="button" class="min-h-[40px] px-gutter-md rounded-full bg-on-brand-yellow text-brand-yellow font-label text-label-md" @click="reload">Update now</button>
  </div>
</template>
