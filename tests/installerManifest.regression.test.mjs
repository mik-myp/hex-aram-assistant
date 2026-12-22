import { copyFile, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir, type } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const asar = appRequire('@electron/asar')
const hostOsPlatform = type() === 'Windows_NT' ? 'win32' : type() === 'Darwin' ? 'darwin' : 'linux'

async function createCompleteArchive(sourceDir, archive, expectedVersion) {
  // glob@14 parses real host OS paths from os.tmpdir(); os.type() stays accurate even when process.platform is mocked to win32.
  await asar.createPackageWithOptions(sourceDir, archive, {
    globOptions: { platform: hostOsPlatform }
  })
  let previousSize = -1
  let stableReads = 0
  for (let attempt = 0; attempt < 3000; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    asar.uncache(archive)
    try {
      const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString())
      if (manifest.version !== expectedVersion) continue
      const { size } = await stat(archive)
      stableReads = size === previousSize ? stableReads + 1 : 0
      previousSize = size
      if (stableReads >= 3) return
    } catch {
      // The ASAR writer resolves before its output stream emits "finish".
    }
  }
  throw new Error(`ASAR archive was not fully written for ${expectedVersion}`)
}

it('BUG-035 reads the new archive after an NSIS upgrade replaces the same pathname', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'hexbuddy-asar-upgrade-'))
  const installDir = join(temporary, 'installed')
  const sourceDir = join(temporary, 'source')
  const archive = join(installDir, 'resources', 'app.asar')
  const candidateArchive = join(temporary, 'candidate.asar')
  try {
    await mkdir(join(installDir, 'resources'), { recursive: true })
    await mkdir(sourceDir)
    const script = await readFile(
      new URL('../scripts/verify-windows-install.mjs', import.meta.url),
      'utf8'
    )
    const functionSource = script.match(/function installedManifest\(\) \{[\s\S]+?\n\}/)[0]
    const installedManifest = runInNewContext(`(${functionSource})`, { asar, join, installDir })
    await writeFile(join(sourceDir, 'a.txt'), 'old')
    await writeFile(join(sourceDir, 'package.json'), JSON.stringify({ version: '0.5.2' }))
    await createCompleteArchive(sourceDir, archive, '0.5.2')
    expect(installedManifest().version).toBe('0.5.2')
    await writeFile(join(sourceDir, 'a.txt'), 'changed payload and offsets'.repeat(20))
    await writeFile(
      join(sourceDir, 'package.json'),
      JSON.stringify({ version: '0.6.0', productName: 'HexBuddy' })
    )
    await createCompleteArchive(sourceDir, candidateArchive, '0.6.0')
    await copyFile(candidateArchive, archive)
    const staleCacheManifest = runInNewContext(
      `(${functionSource.replace('asar.uncache(archive)', '')})`,
      { asar, join, installDir }
    )
    expect(() => staleCacheManifest()).toThrow(/Unexpected token|in JSON/i)
    expect(installedManifest().version).toBe('0.6.0')
  } finally {
    asar.uncache(archive)
    asar.uncache(candidateArchive)
    await rm(temporary, { recursive: true, force: true })
  }
}, 40_000)
