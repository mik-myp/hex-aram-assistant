import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function verifyReleaseVersion(tag, version) {
  assert.match(tag ?? '', /^v\d+\.\d+\.\d+$/, 'A formal release requires a vX.Y.Z tag')
  assert.equal(tag, `v${version}`, 'Release tag must match package.json version')
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  verifyReleaseVersion(process.env.RELEASE_TAG, manifest.version)
  console.log(`Release version verified: ${process.env.RELEASE_TAG}`)
}
