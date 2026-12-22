import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// oxfmt-ignore
// @ts-expect-error Standalone JavaScript tool deliberately has no application dependency.
import { buildReleaseManifest, generateReleaseManifest } from '../scripts/generate-release-manifest.mjs'
import { parseMirrorReleaseManifest } from '../src/main/updater/updateMirror'

const version = '0.9.4'
const installer = Buffer.from('HexBuddy Setup test fixture\n')
const portable = Buffer.from('HexBuddy Portable test fixture\n')
const filenames = ['Setup', 'Portable'].map((kind) => `HexBuddy-${kind}-${version}.exe`)
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
let directory: string
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'hexbuddy-manifest-'))
  await Promise.all(
    filenames.map((name, index) =>
      writeFile(path.join(directory, name), [installer, portable][index])
    )
  )
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('release manifest reproducible assets and atomic publication', () => {
  it('generates exact sizes/hashes, extracts matching notes and parses in the updater', async () => {
    const changelogPath = path.join(directory, 'CHANGELOG.md')
    await writeFile(
      changelogPath,
      '## [Unreleased]\nFuture\n\n## [v0.9.4] - 2026-12-07\n### ✨ 新增功能\n- 镜像清单测试样本。\n\n## [v0.9.3]\nOld\n'
    )
    const result = await generateReleaseManifest({ releaseDir: directory, version, changelogPath })
    const text = await readFile(result.outputPath, 'utf8'),
      raw = JSON.parse(text)
    expect(raw).toEqual({
      schemaVersion: 1,
      version,
      tag: 'v0.9.4',
      publishedAt: null,
      releasePageUrl: 'https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.9.4',
      releaseNotes: '### ✨ 新增功能\n- 镜像清单测试样本。',
      assets: [
        { name: filenames[0], size: installer.length, sha256: digest(installer) },
        { name: filenames[1], size: portable.length, sha256: digest(portable) }
      ]
    })
    expect(parseMirrorReleaseManifest(raw)).toEqual(raw)
    expect((await readdir(directory)).some((name) => name.endsWith('.tmp'))).toBe(false)
    if (process.env.HEXBUDDY_PHASE3_EVIDENCE_DIR) {
      await mkdir(process.env.HEXBUDDY_PHASE3_EVIDENCE_DIR, { recursive: true })
      await writeFile(
        path.join(process.env.HEXBUDDY_PHASE3_EVIDENCE_DIR, 'latest.sample.json'),
        text
      )
    }
  })
  it('defaults to package version and omits unmatched changelog sections', async () => {
    const packagePath = path.join(directory, 'package.json'),
      changelogPath = path.join(directory, 'notes.md')
    await writeFile(packagePath, JSON.stringify({ version }))
    await writeFile(changelogPath, '## [Unreleased]\nDo not publish future notes')
    const { manifest } = await generateReleaseManifest({
      releaseDir: directory,
      packagePath,
      changelogPath
    })
    expect(manifest.version).toBe(version)
    expect(manifest.releaseNotes).toBeUndefined()
  })
  it('isolates prerelease publication from the existing stable manifest', async () => {
    const prereleaseVersion = '1.1.0-beta.1'
    await writeFile(path.join(directory, 'latest.json'), 'stable manifest')
    await Promise.all(
      ['Setup', 'Portable'].map((kind) =>
        writeFile(path.join(directory, `HexBuddy-${kind}-${prereleaseVersion}.exe`), installer)
      )
    )
    const result = await generateReleaseManifest({
      releaseDir: directory,
      version: prereleaseVersion,
      changelogPath: null
    })
    expect(result.outputPath).toBe(path.join(directory, 'prerelease.json'))
    expect(parseMirrorReleaseManifest(result.manifest)?.version).toBe(prereleaseVersion)
    expect(await readFile(path.join(directory, 'latest.json'), 'utf8')).toBe('stable manifest')
    await expect(
      generateReleaseManifest({
        releaseDir: directory,
        version: prereleaseVersion,
        outputPath: path.join(directory, 'latest.json'),
        changelogPath: null
      })
    ).rejects.toThrow('requires prerelease.json')
    await expect(
      generateReleaseManifest({
        releaseDir: directory,
        version,
        outputPath: path.join(directory, 'prerelease.json'),
        changelogPath: null
      })
    ).rejects.toThrow('requires latest.json')
  })
  it('refuses missing/mismatched artifacts and preserves the previous manifest', async () => {
    await writeFile(path.join(directory, 'latest.json'), 'previous')
    await rm(path.join(directory, filenames[1]))
    await writeFile(path.join(directory, 'HexBuddy-Portable-0.9.3.exe'), portable)
    await expect(
      generateReleaseManifest({ releaseDir: directory, version, changelogPath: null })
    ).rejects.toThrow('version mismatch')
    expect(await readFile(path.join(directory, 'latest.json'), 'utf8')).toBe('previous')
  })
  it('rejects empty/non-file artifacts and version path traversal', async () => {
    await writeFile(path.join(directory, filenames[0]), '')
    await expect(generateReleaseManifest({ releaseDir: directory, version })).rejects.toThrow(
      'Invalid artifact'
    )
    await rm(path.join(directory, filenames[0]))
    await mkdir(path.join(directory, filenames[0]))
    await expect(generateReleaseManifest({ releaseDir: directory, version })).rejects.toThrow(
      'Invalid artifact'
    )
    await expect(
      generateReleaseManifest({ releaseDir: directory, version: '../1.0.0' })
    ).rejects.toThrow('Invalid release version')
  })
  it('cleans temporary files when atomic rename fails', async () => {
    const fs = await import('node:fs/promises')
    await expect(
      generateReleaseManifest({
        releaseDir: directory,
        version,
        changelogPath: null,
        fsApi: {
          ...fs,
          rename: async () => {
            throw new Error('disk rename failed')
          }
        }
      })
    ).rejects.toThrow('disk rename failed')
    expect((await readdir(directory)).some((name) => name.endsWith('.tmp'))).toBe(false)
  })
  it.each(['0.9.4', '1.1.0-beta.1'])(
    'uses path.win32 drive resolution, streams and atomic destination paths for %s',
    async (selectedVersion) => {
      const base = 'C:\\repo\\release'
      const names = ['Setup', 'Portable'].map((kind) => `HexBuddy-${kind}-${selectedVersion}.exe`)
      const manifestName = selectedVersion.includes('-') ? 'prerelease.json' : 'latest.json'
      const target = path.win32.join('C:\\repo\\public\\downloads', manifestName)
      const files = new Map<string, Buffer>(
        names.map((name, index) => [path.win32.join(base, name), [installer, portable][index]])
      )
      const fsApi = {
        readdir: vi.fn(async () => names),
        lstat: vi.fn(async (name: string) => ({
          isFile: () => true,
          size: files.get(name)!.length
        })),
        mkdir: vi.fn(),
        writeFile: vi.fn(async (name: string, text: string) => {
          files.set(name, Buffer.from(text))
        }),
        rename: vi.fn(async (from: string, to: string) => {
          files.set(to, files.get(from)!)
          files.delete(from)
        }),
        rm: vi.fn(async (name: string) => {
          files.delete(name)
        })
      }
      const streamFile = async function* (name: string) {
        yield files.get(name)!
      }
      const result = await generateReleaseManifest({
        releaseDir: 'C:\\repo\\build\\..\\release',
        version: selectedVersion,
        outputPath: target,
        changelogPath: null,
        pathApi: path.win32,
        fsApi,
        streamFile
      })
      expect(result.outputPath).toBe(target)
      expect(fsApi.lstat).toHaveBeenCalledWith(path.win32.join(base, names[0]))
      expect(fsApi.mkdir).toHaveBeenCalledWith('C:\\repo\\public\\downloads', { recursive: true })
      expect(fsApi.rename).toHaveBeenCalledWith(
        expect.stringContaining(`${target}.`),
        result.outputPath
      )
      expect(
        parseMirrorReleaseManifest(JSON.parse(files.get(result.outputPath)!.toString()))
      ).toEqual(result.manifest)
    }
  )
  it('returns CLI exit 1 on missing artifacts/version mismatch/invalid arguments and exit 0 on success', () => {
    const script = path.resolve('scripts', 'generate-release-manifest.mjs')
    for (const args of [
      ['--dir', directory, '--version', '1.0.0'],
      ['--unknown', 'true']
    ]) {
      const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
      expect(result.status).toBe(1)
      expect(result.stderr).toMatch(/mismatch|Invalid argument/)
    }
    expect(
      execFileSync(process.execPath, [script, '--dir', directory, '--version', version], {
        encoding: 'utf8'
      })
    ).toContain('2 verified artifacts')
  })
  it('rejects invalid pure-builder inputs, oversized notes and wire payloads above 64KB', () => {
    const assets = filenames.map((name, index) => ({
      name,
      size: [installer, portable][index].length,
      sha256: digest([installer, portable][index])
    }))
    expect(() => buildReleaseManifest({ version: '01.0.0', assets })).toThrow('version')
    expect(() => buildReleaseManifest({ version, assets: assets.slice(0, 1) })).toThrow('Missing')
    expect(() =>
      buildReleaseManifest({
        version,
        assets: [{ ...assets[0], size: 512 * 1024 * 1024 + 1 }, assets[1]]
      })
    ).toThrow('size')
    expect(() =>
      buildReleaseManifest({ version, assets, releaseNotes: 'x'.repeat(48_001) })
    ).toThrow('notes')
    expect(() =>
      buildReleaseManifest({ version, assets, releaseNotes: '中'.repeat(23000) })
    ).toThrow('64KB')
  })
})
