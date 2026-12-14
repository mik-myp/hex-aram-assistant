import { afterEach, describe, expect, it, vi } from 'vitest'
import { mergeGtimgKiwiAugments, selfHealMissingCatalogEntries } from '../src/main/data/catalogSelfHeal'
import { readSeedBundle } from './helpers/regressionFixtures'

vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
const url = 'https://game.gtimg.cn/images/lol/act/img/js/kiwi/kiwi_augments.json'
const kiwi = (overrides: Record<string, unknown> = {}) => ({ augmentID: 1337, name_cn: '尊我为王',
  mode: 'KIWI, KIWI_JADE', level: 'kPrismatic', isPBE: 0, tooltip: '<b>加冕为王</b> @Value@',
  desc: '备用描述', large_Icon: 'https://example.com/king-large.png', small_Icon: 'https://example.com/king.png', ...overrides })

afterEach(() => vi.unstubAllGlobals())
describe('Batch 5A Tencent live augment catalog', () => {
  it('merges the real array shape without mutating existing entries or inventing statistics', () => {
    const existing = readSeedBundle().augments['1048']
    const augments = { '1048': { ...existing, desc: existing.name, iconUrl: '' } }
    const merged = mergeGtimgKiwiAugments(augments, [kiwi(), kiwi({ augmentID: 1048, name_cn: existing.name,
      level: 'kGold', tooltip: '<b>补齐描述</b>', large_Icon: '', small_Icon: 'https://example.com/small.png' })])
    expect(merged['1337']).toMatchObject({ id: '1337', name: '尊我为王', rarity: 'prismatic',
      desc: '加冕为王', iconUrl: 'https://example.com/king-large.png', tags: ['general'],
      pinyinFull: 'zunwoweiwang', pinyinInitials: 'zwww' })
    expect(merged['1048']).toMatchObject({ ...existing, desc: '补齐描述', iconUrl: 'https://example.com/small.png' })
    expect(augments['1048']).toMatchObject({ desc: existing.name, iconUrl: '' })
    expect(merged['1337']).not.toHaveProperty('games')
    expect(merged['1337']).not.toHaveProperty('winRate')
  })
  it('preserves complete metadata and rejects PBE, placeholders, wrong modes and malformed IDs', () => {
    const existing = readSeedBundle().augments['1048']
    const augments = { '1048': existing }
    const invalid = [kiwi({ isPBE: 1 }), kiwi({ isPBE: '1' }), kiwi({ mode: 'CHERRY' }),
      kiwi({ name_cn: 'GoH_Unknown' }), kiwi({ name_cn: 'Some_BlankName' }), kiwi({ name_cn: '  ' }),
      kiwi({ augmentID: -1 }), kiwi({ augmentID: 1.5 }), kiwi({ augmentID: '01' }), null]
    expect(mergeGtimgKiwiAugments(augments, invalid)).toEqual(augments)
    expect(mergeGtimgKiwiAugments(augments, { augments: {} })).toEqual(augments)
    expect(mergeGtimgKiwiAugments(augments, [kiwi({ augmentID: 1048 })])['1048']).toBe(existing)
    expect(mergeGtimgKiwiAugments({}, [kiwi({ level: 'kSilver', tooltip: '', desc: '<i>白银描述</i>' })])['1337'])
      .toMatchObject({ rarity: 'silver', desc: '白银描述' })
    expect(mergeGtimgKiwiAugments({}, [kiwi({ augmentID: 2078, level: 'kPrismatic' })])['2078'].rarity).toBe('gold')
  })
  it('always checks the correct endpoint even when all known metadata is complete, with silent failure', async () => {
    const bundle = readSeedBundle(), augments = { '1048': bundle.augments['1048'] }
    const fetch = vi.fn().mockResolvedValue(Response.json([kiwi()]))
    vi.stubGlobal('fetch', fetch)
    const params = { heroes: {}, augments, items: {}, referencedItemIds: new Set<string>() }
    await selfHealMissingCatalogEntries(params)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(url, { signal: expect.any(AbortSignal) })
    expect(augments).toHaveProperty('1337')
    fetch.mockRejectedValueOnce(new Error('unavailable'))
    await expect(selfHealMissingCatalogEntries(params)).resolves.toBeUndefined()
  })
})
