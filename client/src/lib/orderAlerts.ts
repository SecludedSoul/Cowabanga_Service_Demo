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
let loud: DynamicsCompressorNode | null = null;
/** When this page last sounded an order alert (new order or reminder): reminders wait REMIND_EVERY_MS after it. */
let lastSoundAt = Date.now();
/** A NEW order nobody has accepted (or rejected) yet sounds again this often, on every screen with alerts on. */
export const REMIND_EVERY_MS = 30_000;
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

/**
 * Output for the kitchen alerts: a compressor, then a soft limiter (tanh curve, never above 0.98). The tones go in well
 * above full scale and come out just under it, so they are as loud as the page can make them without clipping (measured
 * offline: about 15 dB louder than the old chime, peak 0.98). A web page cannot go past the device's own media volume:
 * that still has to be turned up on the phone.
 */
function loudOut(c: AudioContext): AudioNode {
  if (!loud) {
    loud = c.createDynamicsCompressor();
    loud.threshold.value = -12;
    loud.knee.value = 0;
    loud.ratio.value = 20;
    loud.attack.value = 0.002;
    loud.release.value = 0.08;
    const makeUp = c.createGain();
    makeUp.gain.value = 1.2;
    const limiter = c.createWaveShaper();
    const curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) curve[i] = 0.98 * Math.tanh((i / 1024 - 1) * 4);
    limiter.curve = curve;
    loud.connect(makeUp).connect(limiter).connect(c.destination);
  }
  return loud;
}

/** One bright beep: a square wave with a sine an octave down under it, in the 1.5-2 kHz range where phone speakers are loudest. */
function beep(c: AudioContext, freq: number, t: number, length: number) {
  const out = loudOut(c);
  for (const [type, f, level] of [['square', freq, 1.4], ['sine', freq / 2, 1.0]] as const) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.value = f;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.01);
    gain.gain.setValueAtTime(level, t + length - 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }
}

/**
 * New-order sound: three rounds of a rising two-tone beep with held tones (about 3.2 s; lengthened on request 2026-12-23), loud and sharp enough to be heard over the oven
 * and the extractor fan. `reminder` = a faster, higher four-beep pattern for an order still waiting for Accept, so staff
 * can tell "new" from "still waiting" without looking.
 */
function chime(reminder = false): boolean {
  const c = audio();
  if (!c || c.state !== 'running') return false;
  const t0 = c.currentTime + 0.03;
  if (reminder) {
    [0, 0.6].forEach((offset) => [0, 0.14, 0.28, 0.42].forEach((d) => beep(c, 2093, t0 + offset + d, 0.1)));
  } else {
    [0, 1.1, 2.2].forEach((offset) => {
      beep(c, 1568, t0 + offset, 0.35);
      beep(c, 2093, t0 + offset + 0.4, 0.55);
    });
  }
  lastSoundAt = Date.now();
  return true;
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

  /** Plays the new-order sound once (the "Test sound" button), e.g. to set the phone's volume. */
  async function testSound() {
    await unlockAudio();
    chime();
  }

  /**
   * Called every second by the kitchen screen with the orders still waiting for Accept (status NEW). While there are
   * any, the reminder sounds every REMIND_EVERY_MS (counted from the last alert this screen played), with a banner that
   * stays until someone accepts or rejects them on any screen.
   */
  function remindWaiting(waiting: Order[], nowMs: number) {
    if (!waiting.length) {
      if (banners.value.some((b) => b.id === 'remind')) dismiss('remind');
      if (!banners.value.length) stopFlash();
      return;
    }
    if (!enabled.value) return;
    const oldest = waiting.reduce((a, b) => (a.createdAt < b.createdAt ? a : b));
    const mins = Math.max(0, Math.floor((nowMs - new Date(oldest.createdAt).getTime()) / 60000));
    const title = waiting.length === 1 ? `Accept #${oldest.orderNumber}` : `${waiting.length} orders waiting for Accept`;
    const body = `${waiting.length === 1 ? describe(oldest) : `#${waiting.map((o) => o.orderNumber).join(', #')}`} · waiting ${mins < 1 ? 'under a minute' : `${mins} min`}`;
    if (banners.value.some((b) => b.id === 'remind')) banners.value = banners.value.map((b) => (b.id === 'remind' ? { ...b, title, body } : b));
    if (nowMs - lastSoundAt < REMIND_EVERY_MS) return;
    chime(true);
    lastSoundAt = nowMs;
    try { navigator.vibrate?.([400, 150, 400, 150, 400]); } catch { /* unsupported */ }
    banners.value = [...banners.value.filter((b) => b.id !== 'remind'), { id: 'remind', title, body }].slice(-3);
    flashTitle(`🔔 ${title}`);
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

  return { enabled, status, permission, banners, enable, disable, resume, notify, dismiss, testSound, remindWaiting };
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
