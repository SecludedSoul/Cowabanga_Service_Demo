import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import type { SessionUser } from '@/lib/types';

export const LIFF_MOCK = import.meta.env.VITE_LIFF_MOCK === 'true';
export const MOCK_STAFF = [
  { lineUserId: 'U_DEMO_HEADSHIFT_001', label: 'Beam S. (HeadShift)' },
  { lineUserId: 'U_DEMO_LINECOOK_002', label: 'Top P. (Line Cook)' },
];

type LiffSdk = (typeof import('@line/liff'))['default'];

// One LIFF start per page: calling init() again on the same page can fail, and the sign-in return code must be read exactly once.
let liffStart: Promise<LiffSdk> | null = null;
/** The last error LIFF gave when starting (kept so a later message can still show it; a second start usually hides the real reason). */
let lastStartError = '';
function startLiff(): Promise<LiffSdk> {
  liffStart ??= (async () => {
    const liff = (await import('@line/liff')).default;
    try {
      await liff.init({ liffId: import.meta.env.VITE_LINE_LIFF_ID ?? '' });
    } catch (e) {
      lastStartError = e instanceof Error ? `${(e as { code?: string }).code ? `${(e as { code?: string }).code}: ` : ''}${e.message}` : 'unknown error';
      console.error('LIFF start failed', e);
      throw new LinkStepError('start', `LINE could not start the app (${lastStartError}). Close this page and open the invite link again from your LINE chat.`);
    }
    return liff;
  })();
  liffStart.catch(() => {
    liffStart = null; // allow a second try
  });
  return liffStart;
}

/** NAMES (never values) of what LINE's SDK keeps in this browser, e.g. "loginTmp accessToken": was the sign-in started, did it finish. */
function liffStoreNames(): string {
  const names = new Set<string>();
  try {
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i) ?? '';
        if (k.startsWith('LIFF_STORE:')) names.add(k.split(':').pop() ?? '');
      }
    }
  } catch {
    /* storage blocked */
  }
  return [...names].sort().join(' ') || 'none';
}

// What the page looked like the moment it was first opened, before LINE's SDK could change the address or storage: it tells
// whether LINE sent a sign-in `code` back and whether the sign-in verifier was still stored. Names only.
const ARRIVED_PARAMS = typeof window === 'undefined' ? 'n/a' : [...new Set([...new URLSearchParams(window.location.search).keys()])].join(' ') || 'none';
const ARRIVED_STORE = typeof window === 'undefined' ? 'n/a' : liffStoreNames();

/** A short technical line for the person to read out to the admin (no tokens, nothing secret). */
function liffDetails(liff: LiffSdk): string {
  try {
    const earlier = lastStartError ? `, earlier LINE error: ${lastStartError}` : '';
    // Only the NAMES of the address parameters (never their values): did LINE send a sign-in code back, or an error?
    const names = [...new Set([...new URLSearchParams(window.location.search).keys()])].join(' ') || 'none';
    return ` [in LINE app: ${liff.isInClient() ? 'yes' : 'no'}, signed in: ${liff.isLoggedIn() ? 'yes' : 'no'}, ${liff.getOS() ?? 'unknown OS'}, LIFF ${liff.getVersion()}, address now: ${names}, address when opened: ${ARRIVED_PARAMS}, LINE data when opened: ${ARRIVED_STORE}, now: ${liffStoreNames()}${earlier}]`;
  } catch {
    return '';
  }
}

// Remembers (per tab) that this invite has just been sent to the LINE sign-in, so a return that is still signed out is not sent again.
const LOGIN_TRY_KEY = 'cb_liff_link_login_try';
const LOGIN_TRY_MS = 5 * 60_000;
function markLoginTry(token: string) {
  try {
    sessionStorage.setItem(LOGIN_TRY_KEY, JSON.stringify({ at: Date.now(), t: token.slice(0, 12) }));
  } catch {
    /* storage blocked: the loop guard is simply off */
  }
}
function recentLoginTry(token: string): boolean {
  try {
    const v = JSON.parse(sessionStorage.getItem(LOGIN_TRY_KEY) ?? 'null') as { at: number; t: string } | null;
    return !!v && v.t === token.slice(0, 12) && Date.now() - v.at < LOGIN_TRY_MS;
  } catch {
    return false;
  }
}
function clearLoginTry() {
  try {
    sessionStorage.removeItem(LOGIN_TRY_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * True on a phone or tablet whose browser is NOT the LINE app. A LIFF page opened there (for example when LINE is set to open
 * links in Chrome) has to sign in through LINE's web login, which on Android hops between apps, opens extra tabs and reloads the
 * page; that is what made the invite page reload again and again. The invite page does not try it: it asks to open the link in LINE.
 */
export function isMobileOutsideLine(ua = navigator.userAgent): boolean {
  return /android|iphone|ipad|ipod/i.test(ua) && !/\bLine\//i.test(ua);
}

/** line://app/<LIFF id>/<path>: asks the phone to open this page inside the LINE app (LIFF URL scheme). Empty when no LIFF id is set. */
export function lineAppUrl(path: string): string {
  const id = import.meta.env.VITE_LINE_LIFF_ID ?? '';
  return id ? `line://app/${id}${path}` : '';
}

/** A failure while linking, with the step it happened at (shown to the person so they can tell the admin). */
export class LinkStepError extends Error {
  constructor(
    readonly step: 'start' | 'sign-in' | 'identity',
    message: string,
  ) {
    super(message);
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<SessionUser | null>(null);
  const loaded = ref(false);

  async function fetchMe() {
    try {
      user.value = (await api<{ user: SessionUser }>('/auth/me')).user;
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) console.error(err);
      user.value = null;
    } finally {
      loaded.value = true;
    }
  }

  async function login(username: string, password: string) {
    user.value = (await api<{ user: SessionUser }>('/auth/login', { body: { username, password } })).user;
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    user.value = null;
  }

  /** Mock LIFF: switch to a seeded staff member without LINE credentials. */
  async function loginAsMockStaff(lineUserId: string) {
    user.value = (await api<{ user: SessionUser }>('/auth/liff-mock', { body: { lineUserId } })).user;
  }

  /** Real LIFF: init the SDK, log in with LINE if needed, exchange the ID token for an app session. */
  async function loginWithLiff() {
    const liff = (await import('@line/liff')).default;
    await liff.init({ liffId: import.meta.env.VITE_LINE_LIFF_ID ?? '' });
    if (!liff.isLoggedIn()) {
      liff.login({ redirectUri: window.location.href });
      return;
    }
    const idToken = liff.getIDToken();
    if (!idToken) throw new Error('LINE did not return an ID token');
    user.value = (await api<{ user: SessionUser }>('/auth/liff', { body: { idToken } })).user;
  }

  /**
   * Invite link: link the LINE account of this phone to the staff account the admin invited, then sign in.
   * Mock mode (no LINE) sends a made-up LINE id so the whole flow can be tried in a normal browser.
   */
  async function linkLine(token: string): Promise<'linked' | 'redirecting'> {
    let body: { token: string; idToken?: string; mockLineUserId?: string };
    if (LIFF_MOCK) {
      body = { token, mockLineUserId: `U_MOCK_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}` };
    } else {
      // Every failure below throws a LinkStepError with a plain sentence and a short technical line, so the page can always
      // show what went wrong (before, a few of these paths ended silently and the button looked dead, then it looped).
      const liff = await startLiff();
      if (!liff.isLoggedIn()) {
        // Inside the LINE app a LIFF page is signed in already, and liff.login() does nothing there: say so instead of staying silent.
        if (liff.isInClient()) {
          throw new LinkStepError('sign-in', `LINE did not sign you in. Close this page and open the invite link again from your LINE chat. If it keeps happening, tell your admin.${liffDetails(liff)}`);
        }
        // Already sent to the LINE sign-in a moment ago and came back still signed out: stop here instead of going round again.
        if (recentLoginTry(token)) {
          clearLoginTry();
          throw new LinkStepError('sign-in', `The LINE sign-in did not finish. Open the invite link from your LINE chat (not from a browser). If it keeps happening, tell your admin.${liffDetails(liff)}`);
        }
        markLoginTry(token);
        // A clean address (no leftover LINE parameters) that stays under the LIFF Endpoint URL.
        liff.login({ redirectUri: `${window.location.origin}/liff/link?token=${encodeURIComponent(token)}` });
        return 'redirecting';
      }
      clearLoginTry();
      const idToken = liff.getIDToken();
      if (!idToken) {
        throw new LinkStepError('identity', `LINE did not share your identity (the LIFF app needs the "openid" scope). Tell your admin.${liffDetails(liff)}`);
      }
      body = { token, idToken };
    }
    user.value = (await api<{ user: SessionUser }>('/auth/liff/link', { body })).user;
    return 'linked';
  }

  /**
   * Called when the invite page opens (real LINE only). Starts LIFF early so a return from the LINE sign-in is processed at once,
   * and reports whether this visit is the return from a sign-in the person already asked for with the button.
   */
  async function prepareLiff(token: string): Promise<{ returnedSignedIn: boolean }> {
    if (LIFF_MOCK) return { returnedSignedIn: false };
    const liff = await startLiff();
    return { returnedSignedIn: liff.isLoggedIn() && recentLoginTry(token) };
  }

  return { user, loaded, fetchMe, login, logout, loginAsMockStaff, loginWithLiff, linkLine, prepareLiff };
});
