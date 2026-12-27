import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5178,
    proxy: {
      '/api': 'http://127.0.0.1:3080',
      '/uploads': 'http://127.0.0.1:3080',
      '/client-assets': 'http://127.0.0.1:3080',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
