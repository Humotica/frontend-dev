import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  base: '/tibet/',
  server: {
    host: '0.0.0.0',
    allowedHosts: ['brein.jaspervandemeent.nl', 'localhost', '127.0.0.1', '192.168.4.76'],
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true
      }
    }
  }
})
