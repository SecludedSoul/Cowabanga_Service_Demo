/**
 * Guard for the LINE invite page against a page that keeps reloading itself (seen on a real phone, 2026-12-15).
 * Every visit of the page is counted in localStorage; when it has loaded many times in a minute the page stops starting
 * LINE and shows what it can see, so the person (and the admin) can tell what is going on instead of watching it spin.
 * Nothing secret is recorded: only times, and the NAMES of the address parameters (never their values).
 */
const KEY = 'cb_liff_link_loads';
const WINDOW_MS = 60_000;
export const LOOP_AT = 5;

/** Count this page load and return how many loads happened in the last minute (this one included). */
export function registerLoad(now = Date.now()): number {
  try {
    const old = JSON.parse(localStorage.getItem(KEY) ?? '[]') as number[];
    const recent = old.filter((t) => typeof t === 'number' && now - t < WINDOW_MS);
    recent.push(now);
    localStorage.setItem(KEY, JSON.stringify(recent.slice(-20)));
    return recent.length;
  } catch {
    return 1; // storage blocked: the guard is simply off
  }
}

export function forgetLoads() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** What this page can tell about itself without starting LINE: no tokens, no values, only names and yes/no. */
export function describePage(loads: number): string {
  const ua = navigator.userAgent;
  const inLine = /\bLine\//i.test(ua);
  const os = /android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'ios' : 'other';
  let from = 'none';
  try {
    if (document.referrer) from = new URL(document.referrer).host;
  } catch {
    from = 'unreadable';
  }
  const names = [...new Set([...new URLSearchParams(window.location.search).keys()])].join(', ') || 'none';
  return `[loaded ${loads} times in a minute, in LINE app: ${inLine ? 'yes' : 'no'}, ${os}, address has: ${names}, came from: ${from}]`;
}
