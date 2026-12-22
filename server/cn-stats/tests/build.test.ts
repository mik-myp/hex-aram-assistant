import assert from 'node:assert/strict'
import path from 'node:path'
import { it } from 'node:test'
import { resolveBuildDirectories } from '../scripts/build.mjs'

it('resolves standalone build directories on Windows independently of the invocation directory', () => {
  assert.deepEqual(resolveBuildDirectories('C:\\repo\\server\\cn-stats', path.win32), {
    source: 'C:\\repo\\server\\cn-stats\\src',
    output: 'C:\\repo\\server\\cn-stats\\dist'
  })
  assert.deepEqual(resolveBuildDirectories('/repo/server/cn-stats', path.posix), {
    source: '/repo/server/cn-stats/src',
    output: '/repo/server/cn-stats/dist'
  })
})
