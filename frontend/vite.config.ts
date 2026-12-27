import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5178,
    proxy: {
      '/api': 'http://127.0.0.1:4086',
      '/invoices/pdf': 'http://127.0.0.1:4086',
      '/estimates/pdf': 'http://127.0.0.1:4086',
      '/payments/pdf': 'http://127.0.0.1:4086',
      '/projects/pdf': 'http://127.0.0.1:4086',
      '/reports': 'http://127.0.0.1:4086',
      '/storage': 'http://127.0.0.1:4086',
      '^/(pay|invoices/pay|payments/pay)/': 'http://127.0.0.1:4086',
      '/paystack-bridge': 'http://127.0.0.1:4086',
    },
  },
})
