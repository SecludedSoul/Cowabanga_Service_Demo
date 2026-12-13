<script setup lang="ts">
withDefaults(defineProps<{ modelValue: string; placeholder?: string; label?: string; large?: boolean }>(), { placeholder: 'Search…', label: 'Search', large: false });
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <div class="relative flex-1 min-w-[180px]">
    <span class="material-symbols-outlined absolute left-gutter-md top-1/2 -translate-y-1/2 text-dark-on-surface-variant pointer-events-none" aria-hidden="true">search</span>
    <input
      :value="modelValue"
      type="search"
      inputmode="search"
      enterkeyhint="search"
      autocomplete="off"
      :placeholder="placeholder"
      :aria-label="label"
      class="w-full pl-12 pr-12 rounded-full bg-dark-surface border border-dark-outline-variant focus:border-brand-yellow outline-none font-body text-body-md [&::-webkit-search-cancel-button]:hidden"
      :class="large ? 'min-h-[48px]' : 'min-h-[44px]'"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      @keydown.esc="emit('update:modelValue', '')"
    />
    <button
      v-if="modelValue"
      type="button"
      aria-label="Clear search"
      class="absolute right-gutter-xs top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-dark-on-surface-variant hover:text-dark-on-surface"
      @click="emit('update:modelValue', '')"
    >
      <span class="material-symbols-outlined" aria-hidden="true">close</span>
    </button>
  </div>
</template>
