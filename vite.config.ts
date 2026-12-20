import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 开发时 Vite 提供 5173，/api 代理到 Node 默认的 3000 端口（同源，Cookie 不需要跨域）。
// 生产由 Node 进程同时托管 dist/ 静态文件与 /api。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
