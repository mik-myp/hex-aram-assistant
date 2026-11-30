import assert from 'node:assert/strict'

export const PRODUCTION_ENTRIES = ['/out/main/index.js', '/out/preload/index.js', '/out/renderer/index.html']

export function verifyPackagedEntries(archiveEntries) {
  const files = archiveEntries.map(file => file.replaceAll('\\', '/'))
  for (const entry of PRODUCTION_ENTRIES) {
    assert.ok(files.includes(entry), `Missing packaged entry: ${entry}`)
  }
  assert.ok(!files.some(file => /\/native-smoke\/|\/tests\/|\/\.qa\//.test(file)), 'QA files leaked into package')
  return files
}
