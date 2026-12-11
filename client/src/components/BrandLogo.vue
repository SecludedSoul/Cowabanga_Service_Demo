<script setup lang="ts">
defineProps<{ heightClass?: string }>();
</script>

<template>
  <img src="/images/logo.png" alt="Cowabunga Bangkok" :class="['w-auto object-contain shrink-0', heightClass ?? 'h-10']" />
</template>
