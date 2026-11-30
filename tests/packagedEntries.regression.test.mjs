import { describe, expect, it } from 'vitest'
import { PRODUCTION_ENTRIES, verifyPackagedEntries } from '../scripts/packaged-entries.mjs'

describe('BUG-021 archive entry verification across platforms', () => {
  it.each(['/', '\\'])('accepts required production entries using %s and normalizes native paths', separator => {
    const entries = [...PRODUCTION_ENTRIES, '/node_modules/koffi/builds/win32_x64/koffi.node']
    expect(verifyPackagedEntries(entries.map(file => file.replaceAll('/', separator)))).toEqual(entries)
  })
  it.each(['tests/example.js', '.qa/report.json', 'out/native-smoke/index.js'])('rejects Windows QA leakage: %s', path => {
    expect(() => verifyPackagedEntries([...PRODUCTION_ENTRIES, `\\${path.replaceAll('/', '\\')}`])).toThrow('QA files leaked')
  })
  it('still rejects a genuinely missing renderer entry', () => {
    expect(() => verifyPackagedEntries(PRODUCTION_ENTRIES.slice(0, 2))).toThrow('Missing packaged entry')
  })
})
