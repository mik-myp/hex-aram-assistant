import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import packageJson from '../package.json'

// Exercise the actual consumers, rather than testing an unrelated top-level matcher.
const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder'))
const libRequire = createRequire(builderRequire.resolve('app-builder-lib'))
const universalRequire = createRequire(libRequire.resolve('@electron/universal'))
interface FileMatcherInstance {
  createFilter(): (file: string, stat: { isDirectory(): boolean }) => boolean
}
const { FileMatcher } = libRequire('./fileMatcher') as {
  FileMatcher: new (
    from: string,
    to: string,
    macro: (pattern: string) => string,
    patterns: string[]
  ) => FileMatcherInstance
}
const { minimatch } = universalRequire('minimatch') as {
  minimatch(path: string, pattern: string, options: { matchBase: boolean }): boolean
}

describe('packager glob compatibility', () => {
  it('preserves application and resource inclusion while excluding source and QA files', () => {
    const root = resolve('packager-fixture')
    const filter = new FileMatcher(
      root,
      resolve('packaged-fixture'),
      (s) => s,
      packageJson.build.files
    ).createFilter()
    for (const path of [
      'out/main/index.js',
      'out/preload/index.js',
      'out/renderer/assets/index.js',
      'resources/icon.png',
      'resources/seed-data/seed-bundle.json'
    ]) {
      expect(filter(join(root, path), { isDirectory: () => false }), path).toBe(true)
    }
    for (const path of [
      'src/main/index.ts',
      'tests/hudPickedAugmentsStrip.render.regression.test.tsx',
      '.qa/native-smoke/report.json',
      'README.md',
      '.env'
    ]) {
      expect(filter(join(root, path), { isDirectory: () => false }), path).toBe(false)
    }
    expect(filter(join(root, 'resources'), { isDirectory: () => true })).toBe(true)
  })

  it('preserves literal directories, exclusions and native addon unpacking', () => {
    const root = resolve('packager-fixture')
    const filter = new FileMatcher(root, root, (s) => s, ['resources', '!**/*.map']).createFilter()
    expect(
      filter(join(root, 'resources/seed-data/seed-bundle.json'), { isDirectory: () => false })
    ).toBe(true)
    expect(filter(join(root, 'resources/debug.js.map'), { isDirectory: () => false })).toBe(false)
    const native = new FileMatcher(
      root,
      root,
      (s) => s,
      packageJson.build.asarUnpack
    ).createFilter()
    expect(
      native(join(root, 'node_modules/koffi/builds/win32_x64/koffi.node'), {
        isDirectory: () => false
      })
    ).toBe(true)
    expect(native(join(root, 'out/main/index.js'), { isDirectory: () => false })).toBe(false)
  })

  it('preserves the universal packager basename matching API', () => {
    expect(minimatch('Contents/Frameworks/native.node', '*.node', { matchBase: true })).toBe(true)
    expect(minimatch('Contents/Resources/info.plist', '*.node', { matchBase: true })).toBe(false)
  })
})
