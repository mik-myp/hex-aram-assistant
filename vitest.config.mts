import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@renderer': resolve(import.meta.dirname, 'src/renderer/src'),
      '@': resolve(import.meta.dirname, 'src/renderer/src')
    }
  },
  test: {
    dir: 'tests',
    environment: 'node',
    setupFiles:
      process.env.HEXBUDDY_TARGET_PLATFORM === 'win32'
        ? ['./tests/helpers/simulateWin32Setup.ts']
        : []
  }
})
