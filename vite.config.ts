import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'

// Shown under the app name so you can tell which build a server is running.
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
})()
const buildLabel = [commit, new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'].filter(Boolean).join(' · ')

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Tailscale serve forwards requests with the machine's *.ts.net name as the Host header.
  const allowedHosts = ['.ts.net', ...(env.VITE_ALLOWED_HOST ? [env.VITE_ALLOWED_HOST] : [])]
  // Bind IPv4 loopback explicitly: "localhost" can resolve to ::1 only (Windows, newer
  // Node), and `tailscale serve 9445` proxies to 127.0.0.1, so it would get no answer.
  const host = '127.0.0.1'

  return {
    plugins: [react(), tailwindcss()],
    define: { __BUILD_LABEL__: JSON.stringify(buildLabel) },
    server: {
      host,
      port: 9445,
      allowedHosts,
    },
    preview: {
      host,
      port: 9445,
      allowedHosts,
    },
  }
})
