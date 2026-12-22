import assert from 'node:assert/strict'
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function verifyReleaseVersion(tag, version) {
  assert.match(
    tag ?? '',
    /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*)?$/,
    'A release requires a valid vX.Y.Z or vX.Y.Z-prerelease SemVer tag'
  )
  assert.equal(tag.trim(), tag, 'Release tag must not contain surrounding whitespace')
  assert.equal(tag, `v${version}`, 'Release tag must match package.json version')
}

export function releaseChannelConfig(tag) {
  verifyReleaseVersion(tag, tag?.slice(1))
  const prerelease = tag.includes('-')
  const electronChannel = prerelease ? tag.slice(tag.indexOf('-') + 1).split('.')[0] : 'latest'
  if (prerelease && !/^[A-Za-z][A-Za-z0-9-]*$/.test(electronChannel)) {
    throw new Error('Prerelease channel must start with a letter for electron-builder metadata')
  }
  return {
    prerelease,
    manifestName: prerelease ? 'prerelease.json' : 'latest.json',
    electronChannel,
    updateMetadata: `${electronChannel}.yml`
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  verifyReleaseVersion(process.env.RELEASE_TAG, manifest.version)
  if (process.env.GITHUB_OUTPUT) {
    const config = releaseChannelConfig(process.env.RELEASE_TAG)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      Object.entries(config)
        .map(([key, value]) => `${key}=${value}\n`)
        .join('')
    )
  }
  console.log(`Release version verified: ${process.env.RELEASE_TAG}`)
}
