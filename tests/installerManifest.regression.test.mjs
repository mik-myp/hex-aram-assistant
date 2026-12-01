import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const asar = appRequire('@electron/asar')

it('BUG-035 reads the new archive after an NSIS upgrade replaces the same pathname', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'hexbuddy-asar-upgrade-'))
  const installDir = join(temporary, 'installed')
  const sourceDir = join(temporary, 'source')
  const archive = join(installDir, 'resources', 'app.asar')
  try {
    await mkdir(join(installDir, 'resources'), { recursive: true })
    await mkdir(sourceDir)
    const script = await readFile(new URL('../scripts/verify-windows-install.mjs', import.meta.url), 'utf8')
    const functionSource = script.match(/function installedManifest\(\) \{[\s\S]+?\n\}/)[0]
    const installedManifest = runInNewContext(`(${functionSource})`, { asar, join, installDir })
    await writeFile(join(sourceDir, 'a.txt'), 'old')
    await writeFile(join(sourceDir, 'package.json'), JSON.stringify({ version: '0.5.2' }))
    await asar.createPackage(sourceDir, archive)
    expect(installedManifest().version).toBe('0.5.2')
    await writeFile(join(sourceDir, 'a.txt'), 'changed payload and offsets'.repeat(20))
    await writeFile(join(sourceDir, 'package.json'), JSON.stringify({ version: '0.6.0', productName: 'HexBuddy' }))
    await asar.createPackage(sourceDir, archive)
    expect(installedManifest().version).toBe('0.6.0')
  } finally {
    asar.uncache(archive)
    await rm(temporary, { recursive: true, force: true })
  }
})
