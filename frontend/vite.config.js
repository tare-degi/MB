import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Forward API calls to the local Express backend so the frontend can use
    // same-origin relative URLs in development (no CORS setup required).
    proxy: {
      '/api': {
        target: 'http://localhost:5050',
        changeOrigin: true,
      },
    },
    // Listen on all interfaces and keep the same port every run so
    // CAREPOINT_FRONTEND_URL (and therefore emailed password-reset links)
    // matches a URL another device on the local network can actually reach.
    host: true,
    port: 5173,
    strictPort: true,
  },
})
