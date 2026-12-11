import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/lib/api';
import type { MenuItem } from '@/lib/types';

export const useMenuStore = defineStore('menu', () => {
  const items = ref<MenuItem[]>([]);
  const loading = ref(false);

  async function load() {
    loading.value = true;
    try {
      items.value = (await api<{ menus: MenuItem[] }>('/menus')).menus;
    } finally {
      loading.value = false;
    }
  }

  return { items, loading, load };
});
