import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const VIRTUAL_CATALOG_ID = 'virtual:hexbuddy-catalog'
const RESOLVED_VIRTUAL_CATALOG_ID = `\0${VIRTUAL_CATALOG_ID}`

function catalogNamesPlugin(): Plugin {
  const seedPath = resolve(import.meta.dirname, '../resources/seed-data/seed-bundle.json')
  return {
    name: 'hexbuddy-catalog-names',
    resolveId(id) {
      if (id === VIRTUAL_CATALOG_ID) return RESOLVED_VIRTUAL_CATALOG_ID
      return null
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_CATALOG_ID) return null
      const heroes: Record<string, string> = {}
      const items: Record<string, string> = {}
      const augments: Record<string, string> = {}
      try {
        const raw = JSON.parse(readFileSync(seedPath, 'utf8')) as {
          heroes?: Array<{ id?: string | number; name?: string; title?: string }>
          items?: Array<{ id?: string | number; name?: string }>
          augments?: Array<{ id?: string | number; name?: string }>
        }
        for (const h of raw.heroes ?? []) {
          if (h.id !== undefined && h.name) {
            heroes[String(h.id)] = h.title ? `${h.name} · ${h.title}` : h.name
          }
        }
        for (const it of raw.items ?? []) {
          if (it.id !== undefined && it.name) items[String(it.id)] = it.name
        }
        for (const aug of raw.augments ?? []) {
          if (aug.id !== undefined && aug.name) augments[String(aug.id)] = aug.name
        }
      } catch {
        // Fallback to empty maps if seed-bundle.json is unavailable
      }
      return `export const CATALOG_NAMES = ${JSON.stringify({ heroes, items, augments })};\n`
    }
  }
}

export default defineConfig({
  base: '/admin/',
  plugins: [react(), tailwindcss(), catalogNamesPlugin()],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, './src')
    }
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api/v1': {
        target: process.env.HEX_ADMIN_API_TARGET ?? 'http://127.0.0.1:8787',
        changeOrigin: false
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
            return 'charts-vendor'
          }
          if (id.includes('node_modules/@tanstack/')) {
            return 'data-vendor'
          }
          if (
            id.includes('node_modules/react/') ||
            id.includes('node_modules/react-dom/') ||
            id.includes('node_modules/react-router')
          ) {
            return 'react-vendor'
          }
          return undefined
        }
      }
    }
  }
})
