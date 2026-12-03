/**
 * Vitest setup file enabled only when `HEXBUDDY_TARGET_PLATFORM=win32`.
 * Forces `process.platform` to `'win32'` so macOS/Linux pre-commit verification
 * exercises every Windows-only code path and catches missing Win32 test mocks
 * before pushing to Windows CI.
 */
if (process.platform !== 'win32') {
  Object.defineProperty(process, 'platform', {
    value: 'win32',
    configurable: true
  })
}
