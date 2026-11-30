import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

// Electron 42+ installs its binary on demand. Use its checksum-verifying installer
// explicitly so installation errors fail here, before development or native tests.
const require = createRequire(import.meta.url)
const installer = require.resolve('electron/install.js')
const result = spawnSync(process.execPath, [installer], {
  stdio: 'inherit',
  timeout: 180_000
})
if (result.error) console.error('[ensure-electron]', result.error.message)
process.exitCode = result.status ?? 1
