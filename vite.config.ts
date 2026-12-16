import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin } from 'vite'
import { contentSecurityPolicy } from './src/core/csp.ts'

// GitHub Pages cannot send headers, so the built page carries its content
// security policy in a <meta> tag. Not in development: Vite's dev server
// needs inline scripts.
function cspMeta(supabaseUrl: string): Plugin {
  return {
    name: 'rankingspill-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(supabaseUrl) },
        injectTo: 'head-prepend',
      },
    ],
  }
}

// The app is a static single-page app. Relative asset paths let the same build
// work under a GitHub Pages project path and later on its own subdomain; the
// hash routes never change the path.
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  const url = env.VITE_SUPABASE_URL ?? ''
  return {
    base: './',
    plugins: [react(), ...(url === '' ? [] : [cspMeta(url)])],
  }
})
