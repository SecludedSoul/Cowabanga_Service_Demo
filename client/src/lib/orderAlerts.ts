import { computed, ref } from 'vue';
import type { Order } from '@/lib/types';

/**
 * New-order alerts for the kitchen screen: a chime, vibration, an in-page banner, a browser notification
 * (where the browser has them) and a flashing tab title while the page is hidden.
 *
 * Browser limits that shape this:
 *  - Sound can only start after a tap on the page, so alerts are switched on with a button (and a stored
 *    "on" state re-arms itself on the first tap after a reload).
 *  - The page has to stay open (the live feed is the page's SSE connection). The screen wake lock keeps
 *    a tablet from sleeping. Real background push (screen locked, app closed) needs Web Push and is not built.
 *  - LINE's in-app browser and iOS Safari have no Notification API; there the chime + banner still work.
 */
const KEY = 'cb.orderAlerts';
const stored = (() => {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
})();

const enabled = ref(stored);
const audioState = ref<'locked' | 'running'>('locked');
const permission = ref<NotificationPermission | 'unsupported'>(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
export interface AlertBanner { id: string; title: string; body: string }
const banners = ref<AlertBanner[]>([]);

let ctx: AudioContext | null = null;
let wakeLock: WakeLockSentinel | null = null;
let titleTimer: number | undefined;
const baseTitle = typeof document !== 'undefined' ? document.title : '';

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      ctx.onstatechange = () => (audioState.value = ctx?.state === 'running' ? 'running' : 'locked');
    }
    return ctx;
  } catch {
    return null;
  }
}

async function unlockAudio() {
  const c = audio();
  if (c && c.state !== 'running') await c.resume().catch(() => undefined);
  audioState.value = c?.state === 'running' ? 'running' : 'locked';
}

/** Two-note chime, played twice so it cuts through kitchen noise. */
function chime() {
  const c = audio();
  if (!c || c.state !== 'running') return;
  const t0 = c.currentTime + 0.02;
  [0, 0.55].forEach((offset) => {
    [[880, 0], [1175, 0.2]].forEach(([freq, delay]) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      const t = t0 + offset + delay;
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  });
}

/**
 * Urgent falling three-note alarm (a different sound from the new-order chime) for the POS when the kitchen rejects an
 * order. Returns false when the browser still blocks sound (no tap on the page yet).
 */
function alarm(): boolean {
  const c = audio();
  if (!c || c.state !== 'running') return false;
  const t0 = c.currentTime + 0.02;
  [0, 0.9].forEach((offset) => {
    [[784, 0], [622, 0.3], [466, 0.6]].forEach(([freq, delay]) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      const t = t0 + offset + delay;
      osc.type = 'square';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.28, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  });
  return true;
}

async function holdScreenAwake() {
  try {
    if (enabled.value && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {
    /* not allowed (e.g. page hidden): retried when the page becomes visible */
  }
}

function flashTitle(text: string) {
  window.clearInterval(titleTimer);
  if (!document.hidden) return;
  let on = false;
  titleTimer = window.setInterval(() => {
    document.title = (on = !on) ? text : baseTitle;
    if (!document.hidden) stopFlash();
  }, 900);
}
function stopFlash() {
  window.clearInterval(titleTimer);
  if (typeof document !== 'undefined') document.title = baseTitle;
}

function describe(order: Order) {
  const lines = order.items.filter((i) => !i.parentItemId).map((i) => `${i.quantity}× ${i.name}`);
  return lines.slice(0, 3).join(', ') + (lines.length > 3 ? ` +${lines.length - 3} more` : '');
}

function onVisibility() {
  if (!document.hidden) {
    stopFlash();
    void holdScreenAwake();
  }
}

export function useOrderAlerts() {
  async function enable() {
    enabled.value = true;
    try { localStorage.setItem(KEY, 'on'); } catch { /* private mode */ }
    await unlockAudio(); // this runs inside the tap, which is what lets the browser play sound later
    chime();
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      permission.value = await Notification.requestPermission().catch(() => 'default' as NotificationPermission);
    }
    document.addEventListener('visibilitychange', onVisibility);
    void holdScreenAwake();
  }

  function disable() {
    enabled.value = false;
    try { localStorage.removeItem(KEY); } catch { /* private mode */ }
    document.removeEventListener('visibilitychange', onVisibility);
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
    stopFlash();
  }

  /** Call once when the kitchen screen opens: re-arms a stored "on" state on the first tap after a reload. */
  function resume() {
    if (!enabled.value) return () => undefined;
    document.addEventListener('visibilitychange', onVisibility);
    void holdScreenAwake();
    const arm = () => void unlockAudio();
    window.addEventListener('pointerdown', arm, { once: true });
    void unlockAudio();
    return () => {
      window.removeEventListener('pointerdown', arm);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  function dismiss(id: string) {
    banners.value = banners.value.filter((b) => b.id !== id);
  }

  /** A new order arrived. Always safe to call: does nothing when alerts are off. */
  function notify(order: Order) {
    if (!enabled.value) return;
    const title = `New order #${order.orderNumber}`;
    const body = describe(order);
    chime();
    try { navigator.vibrate?.([250, 120, 250]); } catch { /* unsupported */ }
    banners.value = [...banners.value.filter((b) => b.id !== order.id), { id: order.id, title, body }].slice(-3);
    window.setTimeout(() => dismiss(order.id), 12000);
    flashTitle(`🔔 ${title}`);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      try { new Notification(title, { body, tag: order.id, requireInteraction: true }); } catch { /* e.g. Android Chrome needs a service worker */ }
    }
  }

  const status = computed(() => {
    if (!enabled.value) return 'off' as const;
    return audioState.value === 'running' ? ('on' as const) : ('locked' as const);
  });

  return { enabled, status, permission, banners, enable, disable, resume, notify, dismiss };
}

/**
 * POS alarm for orders the kitchen rejected. The cashier taps the screen all the time, so the first tap (or key)
 * unlocks sound with no switch to turn on; until then `locked` is true and the screen can say "tap to enable sound".
 */
export function useRejectAlarm() {
  const locked = computed(() => audioState.value !== 'running');

  /** Call once when the POS opens. Returns the cleanup. */
  function arm() {
    const unlock = () => void unlockAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    void unlockAudio();
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }

  /** Sound the alarm and vibrate. Silent (returns false) while the browser still blocks sound. */
  function sound(): boolean {
    try { navigator.vibrate?.([250, 120, 250, 120, 250]); } catch { /* unsupported */ }
    return alarm();
  }

  return { locked, arm, sound };
}
