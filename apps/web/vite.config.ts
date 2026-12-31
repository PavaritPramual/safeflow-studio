import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const apiProxy = {
  '/api': process.env.STUDIO_API_TARGET ?? 'http://127.0.0.1:3000',
}

export default defineConfig({
  plugins: [tailwindcss()],
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
})
