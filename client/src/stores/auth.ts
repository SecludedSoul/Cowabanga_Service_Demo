import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import type { SessionUser } from '@/lib/types';

export const LIFF_MOCK = import.meta.env.VITE_LIFF_MOCK === 'true';
export const MOCK_STAFF = [
  { lineUserId: 'U_DEMO_HEADSHIFT_001', label: 'Beam S. (HeadShift)' },
  { lineUserId: 'U_DEMO_LINECOOK_002', label: 'Top P. (Line Cook)' },
];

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
      // Every failure below throws a LinkStepError with a plain sentence, so the page can always show what went wrong
      // (before, a few of these paths ended silently and the button looked dead).
      const liff = (await import('@line/liff')).default;
      try {
        await liff.init({ liffId: import.meta.env.VITE_LINE_LIFF_ID ?? '' });
      } catch (e) {
        throw new LinkStepError('start', `LINE could not start the app (${e instanceof Error ? e.message : 'unknown error'}). Close this page and open the invite link again from your LINE chat.`);
      }
      if (!liff.isLoggedIn()) {
        // Inside the LINE app a LIFF page is signed in already, and liff.login() does nothing there: say so instead of staying silent.
        if (liff.isInClient()) {
          throw new LinkStepError('sign-in', 'LINE did not sign you in. Close this page and open the invite link again from your LINE chat. If it keeps happening, tell your admin.');
        }
        liff.login({ redirectUri: window.location.href });
        return 'redirecting'; // LINE sends the person back to this same page, where they tap the button again
      }
      const idToken = liff.getIDToken();
      if (!idToken) {
        throw new LinkStepError('identity', 'LINE did not share your identity (the LIFF app needs the "openid" scope). Tell your admin.');
      }
      body = { token, idToken };
    }
    user.value = (await api<{ user: SessionUser }>('/auth/liff/link', { body })).user;
    return 'linked';
  }

  return { user, loaded, fetchMe, login, logout, loginAsMockStaff, loginWithLiff, linkLine };
});
