import { onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * Tells the page when a newer version has been deployed. A tablet left on the POS keeps running the JavaScript it loaded
 * (sometimes for days), so it would miss new buttons and fixes until someone reloads. We compare this build's id with
 * /version.json (served with no-store) every minute and whenever the app comes back to the screen or online.
 * Never reloads by itself (that could throw away a half-made order): the banner asks the person to tap.
 */
const CHECK_EVERY_MS = 60_000;

export function useAppUpdate() {
  const updateReady = ref(false);
  let timer: number | undefined;

  async function check() {
    if (updateReady.value || typeof __APP_VERSION__ === 'undefined') return;
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const { version } = (await res.json()) as { version?: string };
      if (version && version !== __APP_VERSION__) updateReady.value = true;
    } catch {
      // offline or the server is restarting: try again next time
    }
  }
  const onVisible = () => {
    if (!document.hidden) void check();
  };

  onMounted(() => {
    if (import.meta.env.DEV) return; // the dev server always serves the newest code
    void check();
    timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', check);
  });
  onBeforeUnmount(() => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', check);
  });

  return { updateReady, reload: () => window.location.reload() };
}
