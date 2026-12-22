import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => ({
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [react()],
  ...(command === 'serve'
    ? {
        server: {
          proxy: {
            '/api': {
              target: 'http://127.0.0.1:8787',
              changeOrigin: false,
            },
          },
        },
      }
    : {}),
}))

