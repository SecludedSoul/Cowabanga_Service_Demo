/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LIFF_MOCK?: string;
  readonly VITE_LINE_LIFF_ID?: string;
}

/** Id of this build (set by Vite `define`); compared with /version.json to detect a newer deploy. */
declare const __APP_VERSION__: string;
