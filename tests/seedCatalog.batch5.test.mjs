import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeActiveKiwiAugmentRows, resolveSeedOutputDir } from '../scripts/fetch-seed-data.mjs'

describe('Batch 5A build-time live catalog union', () => {
  const kiwi = (overrides = {}) => ({
    augmentID: 1337,
    name_cn: '尊我为王',
    mode: 'KIWI',
    level: 'kPrismatic',
    isPBE: 0,
    ...overrides
  })
  it('keeps the statistical master rows and adds only active valid KIWI metadata', () => {
    const master = { 1048: { name: '珠光护手', rarity: 'gold' } }
    const result = mergeActiveKiwiAugmentRows(master, [
      kiwi(),
      kiwi({ augmentID: 1048, name_cn: '不覆盖主表' }),
      kiwi({ augmentID: 2034, level: 'kGold' }),
      kiwi({ augmentID: 2137, level: 'kSilver' }),
      kiwi({ augmentID: 2078, level: 'kPrismatic' }),
      kiwi({ augmentID: 3176, name_cn: 'GoH_Generic_BlankName' }),
      kiwi({ augmentID: 9999, isPBE: 1 }),
      kiwi({ augmentID: 9998, isPBE: '1' }),
      kiwi({ augmentID: 9997, mode: 'CHERRY' }),
      kiwi({ augmentID: 0 }),
      kiwi({ augmentID: '01' }),
      kiwi({ augmentID: 9996, name_cn: '' })
    ])
    expect(Object.keys(result).sort()).toEqual(['1048', '1337', '2034', '2078', '2137'])
    expect(result['1048']).toBe(master['1048'])
    expect(result['1337']).toEqual({ name: '尊我为王', rarity: 'prismatic' })
    expect(result['2078'].rarity).toBe('gold')
    expect(master).not.toHaveProperty('1337')
  })
  it.each(['C:\\repo\\hex', '\\\\server\\games\\hex'])(
    'resolves seed outputs with path.win32 for %s',
    (root) => {
      const dir = resolveSeedOutputDir(path.win32.join(root, 'scripts'), path.win32)
      expect(dir).toBe(path.win32.join(root, 'resources', 'seed-data'))
      expect(path.win32.relative(root, dir).replace(/\\/g, '/')).toBe('resources/seed-data')
    }
  )
})
