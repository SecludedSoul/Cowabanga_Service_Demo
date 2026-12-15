import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/lib/api';
import type { MenuItem } from '@/lib/types';

/** Everything on a menu card that a cashier could notice changing. */
const signature = (m: MenuItem) => JSON.stringify([m.name, m.category, m.price, m.sizes, m.isHalfHalf, m.needsKitchen, m.description, m.imageUrl]);

export const useMenuStore = defineStore('menu', () => {
  const items = ref<MenuItem[]>([]);
  const loading = ref(false);
  /** When the menu was last fetched (ms since epoch), 0 = never. */
  const loadedAt = ref(0);

  async function load() {
    loading.value = true;
    try {
      items.value = (await api<{ menus: MenuItem[] }>('/menus')).menus;
      loadedAt.value = Date.now();
    } finally {
      loading.value = false;
    }
  }

  /** Fetch the menu again (after an edit in Menu & Stock) and say what is different from what was on screen. */
  async function refresh() {
    const before = new Map(items.value.map((m) => [m.id, signature(m)]));
    await load();
    const now = new Map(items.value.map((m) => [m.id, signature(m)]));
    let added = 0;
    let changed = 0;
    for (const [id, sig] of now) {
      if (!before.has(id)) added++;
      else if (before.get(id) !== sig) changed++;
    }
    const removed = [...before.keys()].filter((id) => !now.has(id)).length;
    return { added, removed, changed };
  }

  return { items, loading, loadedAt, load, refresh };
});
