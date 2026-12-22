import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { PRODUCTION_ENTRIES, verifyPackagedEntries } from '../scripts/packaged-entries.mjs'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const appRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const asarRequire = createRequire(appRequire.resolve('@electron/asar'))
const filesystemSource = readFileSync(
  join(dirname(asarRequire.resolve('@electron/asar')), 'filesystem.js'),
  'utf8'
)

function windowsArchiveFilesystem() {
  const module = { exports: {} }
  runInNewContext(filesystemSource, {
    exports: module.exports,
    require: (id) => (id === 'path' ? win32 : asarRequire(id)),
    Buffer
  })
  const filesystem = new module.exports.Filesystem('C:\\app')
  filesystem.setHeader(
    { files: { out: { files: { main: { files: { 'index.js': { size: 1, offset: '0' } } } } } } },
    0
  )
  return filesystem
}

describe('BUG-021 archive entry verification across platforms', () => {
  it.each(['/', '\\'])(
    'accepts required production entries using %s and normalizes native paths',
    (separator) => {
      const entries = [...PRODUCTION_ENTRIES, '/node_modules/koffi/builds/win32_x64/koffi.node']
      expect(verifyPackagedEntries(entries.map((file) => file.replaceAll('/', separator)))).toEqual(
        entries
      )
    }
  )
  it.each(['tests/example.js', '.qa/report.json', 'out/native-smoke/index.js'])(
    'rejects Windows QA leakage: %s',
    (path) => {
      expect(() =>
        verifyPackagedEntries([...PRODUCTION_ENTRIES, `\\${path.replaceAll('/', '\\')}`])
      ).toThrow('QA files leaked')
    }
  )
  it.each([
    ['resources', 'native', 'hexbuddy-ocr.exe'],
    ['resources', 'native', 'Program.cs'],
    ['scripts', 'legacy.ps1'],
    ['resources', 'LEGACY.PS1']
  ])('rejects native helper or shell sources in Windows archives: %s', (...segments) => {
    const entry = win32.join(win32.sep, ...segments)
    expect(() => verifyPackagedEntries([...PRODUCTION_ENTRIES, entry])).toThrow('QA files leaked')
  })
  it('still rejects a genuinely missing renderer entry', () => {
    expect(() => verifyPackagedEntries(PRODUCTION_ENTRIES.slice(0, 2))).toThrow(
      'Missing packaged entry'
    )
  })
  it.each(['\n', '\r\n'])(
    'uses a Windows-native relative path when extracting an entry from source with %j endings',
    (lineEnding) => {
      const source = readFileSync(
        new URL('../scripts/verify-packaged-app.mjs', import.meta.url),
        'utf8'
      ).replace(/\r?\n/g, lineEnding)
      const expression = source.match(
        /asar\.extractFile\(archive,\s*([^\n]+?)\),\s*await readFile/
      )[1]
      const archivePath = runInNewContext(expression, {
        file: '/out/main/index.js',
        normalize: win32.normalize
      })
      expect(windowsArchiveFilesystem().getFile(archivePath)).toMatchObject({ size: 1 })
    }
  )
})
