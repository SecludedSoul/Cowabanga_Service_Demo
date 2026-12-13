import { onBeforeUnmount, onMounted, watch } from 'vue';
import type { Ref } from 'vue';

/**
 * Freezes the page behind an open dialog or drawer. A fixed body is the one trick that also stops iOS/iPadOS
 * (Safari and Chrome) from scrolling or rubber-banding the content underneath when the finger drags on the overlay.
 * Locks are counted, so two dialogs open at once release the page only when both are closed.
 */
let locks = 0;
let savedY = 0;

function lock() {
  if (locks++ > 0) return;
  savedY = window.scrollY;
  const b = document.body.style;
  b.position = 'fixed';
  b.top = `-${savedY}px`;
  b.left = '0';
  b.right = '0';
  b.width = '100%';
  b.overflow = 'hidden';
  document.documentElement.style.overscrollBehavior = 'none';
}

function unlock() {
  if (locks === 0 || --locks > 0) return;
  const b = document.body.style;
  b.position = b.top = b.left = b.right = b.width = b.overflow = '';
  document.documentElement.style.overscrollBehavior = '';
  window.scrollTo(0, savedY);
}

/** For a component that only exists while it is open (v-if): locks while mounted. */
export function useScrollLock() {
  onMounted(lock);
  onBeforeUnmount(unlock);
}

/** For something that stays mounted and toggles: locks while `open` is true. */
export function useScrollLockWhile(open: Ref<boolean>) {
  let held = false;
  const sync = (v: boolean) => {
    if (v && !held) { lock(); held = true; }
    else if (!v && held) { unlock(); held = false; }
  };
  watch(open, sync, { immediate: true });
  onBeforeUnmount(() => sync(false));
}
