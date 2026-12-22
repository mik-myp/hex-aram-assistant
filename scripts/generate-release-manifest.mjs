import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractExactChangelogSection } from './extract-changelog.mjs'
import { releaseChannelConfig } from './verify-release-version.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MAX_SIZE = 512 * 1024 * 1024
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*)?$/

/** Pure wire-format builder, deliberately independent of desktop and server source. */
export function buildReleaseManifest({ version, assets, releaseNotes, publishedAt = null }) {
  if (typeof version !== 'string' || version.length > 64 || !SEMVER.test(version))
    throw new Error('Invalid release version')
  const expected = ['Setup', 'Portable'].map((kind) => `HexBuddy-${kind}-${version}.exe`)
  if (
    !Array.isArray(assets) ||
    assets.length !== 2 ||
    expected.some((name) => !assets.some((asset) => asset.name === name))
  ) {
    throw new Error('Missing Setup/Portable artifact or artifact version mismatch')
  }
  for (const asset of assets) {
    if (
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      asset.size > MAX_SIZE ||
      !/^[a-f\d]{64}$/i.test(asset.sha256)
    ) {
      throw new Error('Invalid artifact size or SHA-256')
    }
  }
  if (
    publishedAt !== null &&
    (typeof publishedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T/.test(publishedAt) ||
      !Number.isFinite(Date.parse(publishedAt)))
  )
    throw new Error('Invalid publication date')
  if (
    releaseNotes !== undefined &&
    (typeof releaseNotes !== 'string' || releaseNotes.length > 48_000)
  ) {
    throw new Error('Release notes exceed manifest limits')
  }
  const manifest = {
    schemaVersion: 1,
    version,
    tag: `v${version}`,
    publishedAt,
    releasePageUrl: `https://github.com/mik-myp/hex-aram-assistant/releases/tag/v${version}`,
    ...(releaseNotes ? { releaseNotes } : {}),
    assets: expected.map((name) => {
      const asset = assets.find((item) => item.name === name)
      return { name, size: asset.size, sha256: asset.sha256.toLowerCase() }
    })
  }
  if (Buffer.byteLength(JSON.stringify(manifest, null, 2) + '\n') > 64 * 1024)
    throw new Error('Manifest exceeds 64KB')
  return manifest
}

/** Stream artifacts, then atomically publish latest.json only after both are validated. */
export async function generateReleaseManifest({
  releaseDir = path.join(root, 'release'),
  version,
  packagePath = path.join(root, 'package.json'),
  changelogPath = path.join(root, 'CHANGELOG.md'),
  outputPath,
  publishedAt = null,
  pathApi = path,
  fsApi = fs,
  streamFile = createReadStream
} = {}) {
  const directory = pathApi.resolve(releaseDir)
  const selectedVersion =
    version ?? JSON.parse(await fsApi.readFile(pathApi.resolve(packagePath), 'utf8')).version
  // Validate before constructing filenames or reading any artifacts.
  if (
    typeof selectedVersion !== 'string' ||
    selectedVersion.length > 64 ||
    !SEMVER.test(selectedVersion)
  )
    throw new Error('Invalid release version')
  const manifestName = releaseChannelConfig(`v${selectedVersion}`).manifestName
  const target = pathApi.resolve(outputPath ?? pathApi.join(directory, manifestName))
  if (pathApi.basename(target) !== manifestName)
    throw new Error(`Release channel requires ${manifestName}`)
  const names = await fsApi.readdir(directory),
    assets = []
  for (const kind of ['Setup', 'Portable']) {
    const name = `HexBuddy-${kind}-${selectedVersion}.exe`
    if (!names.includes(name)) throw new Error(`Missing artifact or version mismatch: ${name}`)
    const source = pathApi.join(directory, name)
    const info = await fsApi.lstat(source)
    if (
      !info.isFile() ||
      !Number.isSafeInteger(info.size) ||
      info.size <= 0 ||
      info.size > MAX_SIZE
    )
      throw new Error(`Invalid artifact: ${name}`)
    const hash = createHash('sha256')
    let size = 0
    for await (const chunk of streamFile(source)) {
      size += chunk.byteLength
      hash.update(chunk)
    }
    if (size !== info.size) throw new Error(`Artifact changed while hashing: ${name}`)
    assets.push({ name, size, sha256: hash.digest('hex') })
  }
  let releaseNotes
  if (changelogPath) {
    try {
      releaseNotes =
        extractExactChangelogSection(
          await fsApi.readFile(pathApi.resolve(changelogPath), 'utf8'),
          selectedVersion
        ) ?? undefined
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
  const manifest = buildReleaseManifest({
    version: selectedVersion,
    assets,
    releaseNotes,
    publishedAt
  })
  const temporary = `${target}.${randomUUID()}.tmp`
  await fsApi.mkdir(pathApi.dirname(target), { recursive: true })
  try {
    await fsApi.writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx'
    })
    await fsApi.rename(temporary, target)
  } finally {
    await fsApi.rm(temporary, { force: true })
  }
  return { manifest, outputPath: target }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2),
      options = {}
    const flags = {
      '--dir': 'releaseDir',
      '--version': 'version',
      '--output': 'outputPath',
      '--changelog': 'changelogPath',
      '--published-at': 'publishedAt'
    }
    for (let index = 0; index < args.length; index++) {
      const key = flags[args[index]]
      if (!key || !args[index + 1] || args[index + 1].startsWith('--'))
        throw new Error(`Invalid argument: ${args[index]}`)
      options[key] = args[++index]
    }
    const result = await generateReleaseManifest(options)
    console.log(
      `Release manifest: ${result.manifest.tag}, ${result.manifest.assets.length} verified artifacts -> ${result.outputPath}`
    )
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
