import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

// One id per build. The page compares it with /version.json (always fetched fresh) so a tablet that kept the app open
// across a deploy notices and offers a reload instead of running the old code for days.
const BUILD_ID = `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${(process.env.RAILWAY_GIT_COMMIT_SHA ?? '').slice(0, 7) || 'local'}`;

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(BUILD_ID) },
  plugins: [
    vue(),
    tailwindcss(),
    {
      name: 'emit-version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: BUILD_ID }) });
      },
    },
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // VITE_* variables live in the repo-root .env so server and client share one file.
  envDir: '..',
  server: {
    port: 5173,
    proxy: {
      // Express runs on :3000 in dev; same-origin cookies + SSE just work through this proxy.
      // 127.0.0.1, not "localhost": on Windows/Node 22 localhost resolves to ::1 but Express binds 0.0.0.0 (IPv4).
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
});
