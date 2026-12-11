import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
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
