import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const devProxyTarget = process.env.VITE_DEV_PROXY_TARGET || 'http://localhost:8101';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 8000,
    proxy: {
      '/api': {
        target: devProxyTarget,
        changeOrigin: true,
      }
    }
  }
});
