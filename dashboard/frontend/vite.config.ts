import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'

// Same as dashboard/server.py: the dev proxy adds the agent's admin token server-side.
function adminToken(): string {
  if (process.env.NIRVIGHNAM_ADMIN_TOKEN) return process.env.NIRVIGHNAM_ADMIN_TOKEN
  try {
    return readFileSync(new URL('../../state/admin.token', import.meta.url), 'utf8').trim()
  } catch {
    return ''
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api/agent': {
        target: 'http://localhost:8100',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/agent/, ''),
        configure: (proxy) => {
          proxy.on('proxyReq', (request) => {
            const token = adminToken()
            if (token) request.setHeader('x-admin-token', token)
          })
        },
      },
      '/api/chaos': {
        target: 'http://localhost:8200',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/chaos/, ''),
      },
    },
  },
})
