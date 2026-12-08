import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const root = (path: string) => resolve(import.meta.dirname, path)

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@github/copilot-sdk', 'vscode-jsonrpc'] })],
    build: { rollupOptions: { input: root('app/main/index.ts') } }
  },
  preload: {
    build: { rollupOptions: { input: root('app/preload/index.ts'), output: { format: 'cjs', entryFileNames: 'index.cjs' } } }
  },
  renderer: {
    root: root('app/renderer'),
    build: { rollupOptions: { input: root('app/renderer/index.html') } },
    plugins: [react(), {
      name: 'little-hero-csp',
      transformIndexHtml(html, context) {
        const devScripts = context.server ? " 'unsafe-inline'" : ''
        const connection = context.server ? "'self' ws: wss:" : "'none'"
        return html.replace('HERO_CSP', [
          "default-src 'self'", `script-src 'self'${devScripts}`, "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: littlehero-media:", 'media-src littlehero-media: blob:',
          `connect-src ${connection}`, "object-src 'none'", "base-uri 'none'", "form-action 'none'"
        ].join('; '))
      }
    }]
  }
})
