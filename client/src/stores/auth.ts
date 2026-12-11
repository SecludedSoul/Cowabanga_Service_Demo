import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import type { SessionUser } from '@/lib/types';

export const LIFF_MOCK = import.meta.env.VITE_LIFF_MOCK === 'true';
export const MOCK_STAFF = [
  { lineUserId: 'U_DEMO_HEADSHIFT_001', label: 'Beam S. (HeadShift)' },
  { lineUserId: 'U_DEMO_LINECOOK_002', label: 'Top P. (Line Cook)' },
];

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

  return { user, loaded, fetchMe, login, logout, loginAsMockStaff, loginWithLiff };
});
