import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const paths = vi.hoisted(() => ({ directory: '' }))
vi.mock('electron', () => ({ app: { getPath: () => paths.directory } }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
import { buildMatchRecap } from '../src/main/ai/matchRecap'
import { matchHistoryContext } from '../src/main/game/matchHistoryContext'
import { appendLocalMatchRecord, getLocalMatchHistorySummary, readLocalMatchHistory,
  summarizeMatchHistoryRecords } from '../src/main/data/matchHistoryStore'
import { parseLocalMatchHistory } from '../src/shared/matchHistorySchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { fullRecapRecord, legacyRecapRecord } from './helpers/phase2Fixtures'

const bundle = readSeedBundle()
afterEach(async () => { if (paths.directory) await rm(paths.directory, { recursive: true, force: true }); paths.directory = '' })

describe('v0.9.6 deterministic local recaps', () => {
  it('outputs the full-context and entirely optional-field-free legacy acceptance samples', () => {
    const record = fullRecapRecord(), wishlist = [record.pickedAugmentIds[0]]
    const full = buildMatchRecap(record, bundle, wishlist), legacy = buildMatchRecap(legacyRecapRecord(), bundle, wishlist)
    expect(full.tags.map(tag => tag.label)).toEqual(['黄金连招达成', '心愿卡实战命中', '灼烧机制与灼烧装契合', '敌方多回复但全队缺重伤'])
    expect(full.matchedWishlistIds).toEqual(wishlist)
    expect(buildMatchRecap(record, bundle, wishlist)).toEqual(full)
    expect(legacy.headline).toBe('海斗战绩存档')
    expect(legacy.tags.every(tag => tag.tone !== 'warn')).toBe(true)
    console.log('RECAP_FULL_JSON=' + JSON.stringify(full, null, 2))
    console.log('RECAP_LEGACY_JSON=' + JSON.stringify(legacy, null, 2))
  })
  it('recovers golden pairs for old records and never infers enemy counters without snapshots', () => {
    const record = { ...legacyRecapRecord(), pickedAugmentIds: fullRecapRecord().pickedAugmentIds }
    const recap = buildMatchRecap(record, bundle)
    expect(recap.tags[0].label).toBe('黄金连招达成')
    expect(recap.tags.some(tag => tag.tone === 'warn')).toBe(false)
    expect(buildMatchRecap(record, null).tags.length).toBeGreaterThan(0)
  })
  it('recognizes anti-heal and allied coverage but does not treat unknown ally data as absence', () => {
    const record = { ...fullRecapRecord(), goldenComboNames: [], pickedAugmentIds: [], enemyTankCount: 0 }
    expect(buildMatchRecap({ ...record, finalItemIds: ['3165'] }, bundle).tags[0].label).toBe('对策重伤到位')
    expect(buildMatchRecap({ ...record, allyHasAntiHeal: true }, bundle).tags[0].label).toBe('队友已补重伤')
    for (const patch of [{ allyHasAntiHeal: undefined }, { finalItemIds: ['9999999'] }]) {
      expect(buildMatchRecap({ ...record, ...patch }, bundle).tags.some(tag => tag.tone === 'warn')).toBe(false)
    }
  })
  it.each(['3036', '3135', '3153'])('recognizes percent penetration or health damage on %s against multiple tanks', itemId => {
    const record = { ...fullRecapRecord(), pickedAugmentIds: [], goldenComboNames: [], enemyHealThreat: 0, finalItemIds: [itemId] }
    expect(buildMatchRecap(record, bundle).tags[0].label).toBe('打坦对策到位')
    expect(buildMatchRecap({ ...record, finalItemIds: ['3089'] }, bundle).tags[0].tone).toBe('warn')
  })
  it.each([['尖端发明家', '3157', '装备急速与冷却装契合'], ['珠光护手', '3031', '法术暴击与暴击装契合']])(
    'recognizes strong %s synergy', (name, itemId, label) => {
      const id = Object.values(bundle.augments).find(a => a.name === name)!.id
      expect(buildMatchRecap({ ...legacyRecapRecord(), pickedAugmentIds: [id], finalItemIds: [itemId] }, bundle).tags[0].label).toBe(label)
    })
  it.each([[0.7, '3065', '魔抗'], [0.3, '3075', '护甲']] as const)('checks frontline resistance at AP ratio %s', (ratio, itemId, name) => {
    const record = { ...legacyRecapRecord(), heroId: '12', buildStyle: 'TANK' as const, enemyApRatio: ratio }
    expect(buildMatchRecap({ ...record, finalItemIds: [itemId] }, bundle).tags[0].label).toBe(`${name}对策到位`)
    expect(buildMatchRecap({ ...record, finalItemIds: [] }, bundle).tags[0].label).toBe(`前排可补${name}`)
  })
  it('aggregates unique wishlists with decided-only win rates and numeric descending patch filters', () => {
    const first = fullRecapRecord(), id = first.pickedAugmentIds[0]
    const [major, minor] = bundle.meta.patch.split('.').map(Number)
    const nextPatch = `${major}.${minor + 1}`
    const summary = summarizeMatchHistoryRecords([first, { ...first, id: 'b', patch: '16.9', result: 'loss' },
      { ...first, id: 'c', patch: nextPatch, result: 'unknown', pickedAugmentIds: [id, id] }], bundle, [id, id, '999999'])
    expect(summary.availablePatches).toEqual([nextPatch, bundle.meta.patch, '16.9'])
    expect(summary.wishlistStats).toEqual([{ augmentId: id, count: 3, wins: 1, decided: 2 }])
    expect(Object.keys(summary.recapsById)).toHaveLength(3)
  })
  it('captures read-only context while leaving unavailable teammate equipment unknown', () => {
    const state = makeGameState({ myHeroId: '63', pickedAugmentIds: fullRecapRecord().pickedAugmentIds,
      enemyHeroIds: ['16', '50'], allyHeroIds: ['63', '1', '22', '54', '12'] })
    expect(matchHistoryContext(state, bundle)).toMatchObject({ patch: bundle.meta.patch, enemyHealThreat: 2,
      goldenComboNames: ['炼狱无限火链'] })
    expect(matchHistoryContext(state, bundle).allyHasAntiHeal).toBeUndefined()
    const allies = ['1', '22', '54', '12'].map(heroId => ({ heroId, itemIds: [] as string[], kills: 0, deaths: 0, assists: 0, isFedCarry: false }))
    state.allyPlayers = allies
    expect(matchHistoryContext(state, bundle).allyHasAntiHeal).toBe(false)
    allies[0].itemIds = ['3165']
    expect(matchHistoryContext(state, bundle).allyHasAntiHeal).toBe(true)
    expect(matchHistoryContext(makeGameState(), bundle).enemyApRatio).toBeUndefined()
  })
})

describe('v0.9.6 disk history trust boundary', () => {
  it('drops invalid rows, whitelists fields, clamps numbers, deduplicates IDs and bounds the newest 200', () => {
    const input = Array.from({ length: 205 }, (_, i) => ({ ...fullRecapRecord(), id: `row-${i}` }))
    const bad = { ...fullRecapRecord(), kills: -10, deaths: 2e8, enemyApRatio: 5, enemyHealThreat: -2,
      buildStyle: 'evil', routeTitle: 'x\n', nickname: 'private', pickedAugmentIds: ['1030', '1030', '__proto__'] }
    const clean = parseLocalMatchHistory([null, {}, { ...bad, endedAt: 'invalid' }, bad, bad, ...input])
    expect(clean).toHaveLength(200)
    expect(clean[0]).toMatchObject({ kills: 0, deaths: 1000, enemyApRatio: 1, enemyHealThreat: 0, pickedAugmentIds: ['1030'] })
    expect(clean[0]).not.toHaveProperty('nickname')
    expect(clean[0]).not.toHaveProperty('buildStyle')
    expect(clean[0]).not.toHaveProperty('routeTitle')
    expect(parseLocalMatchHistory({ records: input })).toEqual([])
  })
  it('keeps no-arg summary compatibility, survives corrupt JSON, and writes at most 200 cleaned records', async () => {
    paths.directory = await mkdtemp(join(tmpdir(), 'hb-history-'))
    const path = join(paths.directory, 'match-history.json')
    await writeFile(path, '{ broken')
    expect((await getLocalMatchHistorySummary()).totalMatches).toBe(0)
    await writeFile(path, JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ ...legacyRecapRecord(), id: `old-${i}` }))))
    expect(await appendLocalMatchRecord(fullRecapRecord())).toBe(true)
    expect(JSON.parse(await readFile(path, 'utf8'))).toHaveLength(200)
    expect(await readLocalMatchHistory()).toHaveLength(200)
    const summary = await getLocalMatchHistorySummary(bundle, fullRecapRecord().pickedAugmentIds)
    expect(summary.wishlistStats).toHaveLength(2)
    expect(summary.recapsById[summary.records[0].id].tags.length).toBeLessThanOrEqual(4)
  })
})
