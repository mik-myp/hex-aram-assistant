import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

// Skip in CI runners or non-git tarballs.
if (process.env.CI || !existsSync(resolve(process.cwd(), '.git'))) {
  process.exit(0)
}

const result = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], {
  stdio: 'ignore'
})

if (result.status === 0) {
  console.log('[git-hooks] Configured core.hooksPath -> .githooks (Windows pre-commit gate active)')
}
