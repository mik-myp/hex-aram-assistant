import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ directory: '', log: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => mocks.directory } }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
import { appendLocalMatchRecord, clearLocalMatchHistory, readLocalMatchHistory,
  reconcileLocalMatchHistory, reconcileMatchHistoryRecords } from '../src/main/data/matchHistoryStore'
import { matchGoldenComboNames } from '../src/main/ai/matchRecap'
import { authoritativeSnapshot, historyCreation, historyRecord } from './helpers/lcuHistoryFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'
import { fullRecapRecord } from './helpers/phase2Fixtures'

const bundle = readSeedBundle()
beforeEach(async () => { mocks.directory = await mkdtemp(join(tmpdir(), 'hb-v103-history-')); mocks.log.mockClear() })
afterEach(async () => { await readLocalMatchHistory(); await rm(mocks.directory, { recursive: true, force: true }) })

describe('v1.0.3 atomic authoritative reconciliation', () => {
  it('matches gameId first, recomputes golden combos, keeps context, strips identity and writes once', async () => {
    const path = join(mocks.directory, 'match-history.json')
    const record = historyRecord({ gameId: '123' }), picks = fullRecapRecord().pickedAugmentIds
    await writeFile(path, JSON.stringify([{ ...record, puuid: 'PRIVATE-PUUID', summonerName: 'PRIVATE-NAME' }]))
    const snapshot = authoritativeSnapshot({ pickedAugmentIds: picks, allyHeroIds: ['22', '1', '2', '3', '4'],
      enemyHeroIds: ['30', '31', '32', '33', '34'] })
    expect(await reconcileLocalMatchHistory([snapshot], bundle)).toBe(1)
    const saved = await readFile(path, 'utf8'), clean = (await readLocalMatchHistory())[0]
    const { gameCreationMs: _creation, ...gameplay } = snapshot
    expect(clean).toMatchObject({ ...record, ...gameplay, id: record.id, verifiedByLcu: true,
      goldenComboNames: matchGoldenComboNames(picks, bundle) })
    expect(clean).not.toHaveProperty('gameCreationMs')
    expect(clean.goldenComboNames?.length).toBeGreaterThan(0)
    expect(saved + JSON.stringify(mocks.log.mock.calls)).not.toMatch(/PRIVATE|puuid|summonerName|accountId|summonerId|riotId/)
    const before = await stat(path)
    expect(await reconcileLocalMatchHistory([authoritativeSnapshot()], bundle)).toBe(0)
    expect((await stat(path)).mtimeMs).toBe(before.mtimeMs)
    await expect(readFile(`${path}.tmp`)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('prioritizes exact matches over an earlier closer legacy record and consumes each snapshot once', () => {
    const exact = historyRecord({ id: 'exact', gameId: '123', endedAt: new Date(1).toISOString() })
    const legacy = historyRecord({ id: 'legacy' })
    const result = reconcileMatchHistoryRecords([legacy, exact], [authoritativeSnapshot(), authoritativeSnapshot()], bundle)
    expect(result.updatedCount).toBe(1)
    expect(result.records[0]).toBe(legacy)
    expect(result.records[1].verifiedByLcu).toBe(true)
  })
  it('reserves all verified game IDs before matching legacy or exact unverified records', () => {
    const verified = historyRecord({ id: 'verified', gameId: '1001', result: 'win', verifiedByLcu: true })
    const legacy = historyRecord({ id: 'legacy' })
    const legacyResult = reconcileMatchHistoryRecords([legacy, verified], [authoritativeSnapshot({ gameId: '1001' })])
    expect(legacyResult.updatedCount).toBe(0)
    expect(legacyResult.records[0]).toBe(legacy)
    const duplicate = historyRecord({ id: 'duplicate', gameId: '1001' })
    const result = reconcileMatchHistoryRecords([legacy, duplicate, verified], [authoritativeSnapshot({ gameId: '1001' })])
    expect(result.updatedCount).toBe(0)
    expect(result.records).toEqual([legacy, duplicate, verified])
    expect(result.records[0]).toBe(legacy)
    expect(result.records[2]).toBe(verified)
    const another = reconcileMatchHistoryRecords([legacy, verified], [
      authoritativeSnapshot({ gameId: '1001' }), authoritativeSnapshot({ gameId: '1002' })])
    expect(another.updatedCount).toBe(1)
    expect(another.records[0]).toMatchObject({ gameId: '1002', verifiedByLcu: true })
  })
  it('chooses the nearest same-hero legacy record within inclusive ±3 minutes', () => {
    const end = historyCreation + 1_200_000
    const records = [historyRecord({ id: 'far', endedAt: new Date(end + 100_000).toISOString() }),
      historyRecord({ id: 'near', endedAt: new Date(end - 20_000).toISOString() }),
      historyRecord({ id: 'wrong-hero', heroId: '60' })]
    const result = reconcileMatchHistoryRecords(records, [authoritativeSnapshot()])
    expect(result.updatedCount).toBe(1)
    expect(result.records[1]).toMatchObject({ gameId: '123', verifiedByLcu: true })
    for (const delta of [-180_000, 180_000]) {
      expect(reconcileMatchHistoryRecords([historyRecord({ endedAt: new Date(end + delta).toISOString() })],
        [authoritativeSnapshot()]).updatedCount).toBe(1)
    }
    expect(reconcileMatchHistoryRecords([historyRecord({ durationSec: 1160, endedAt: new Date(end + 180_001).toISOString() })],
      [authoritativeSnapshot()]).updatedCount).toBe(0)
    expect(reconcileMatchHistoryRecords([historyRecord({ gameId: '999' })], [authoritativeSnapshot()]).updatedCount).toBe(0)
    expect(reconcileMatchHistoryRecords([historyRecord({ gameId: '123', heroId: '60' })], [authoritativeSnapshot()]).updatedCount).toBe(0)
  })
  it('does not erase nonempty picks/items, known results, context or partial rosters on empty/invalid LCU fields', () => {
    const record = historyRecord({ result: 'loss', kills: 5, allyHeroIds: ['22'], enemyHeroIds: [] })
    const snapshot = authoritativeSnapshot({ pickedAugmentIds: [], finalItemIds: [], result: 'unknown',
      finalLevel: 0, kills: -1, deaths: Infinity, patch: 'private', allyHeroIds: ['22', '1', '2', '3', '4'], enemyHeroIds: ['1'] })
    const clean = reconcileMatchHistoryRecords([record], [snapshot], bundle).records[0]
    expect(clean).toMatchObject({ pickedAugmentIds: ['1134'], finalItemIds: ['1055'], goldenComboNames: ['旧错误连招'],
      finalLevel: 17, result: 'loss', kills: 5, allyHeroIds: ['22'], enemyHeroIds: [], routeTitle: record.routeTitle })
    expect(clean.patch).toBeUndefined()
    expect(clean.deaths).toBeUndefined()
    expect(reconcileMatchHistoryRecords([record], [authoritativeSnapshot({ durationSec: 0 })]).updatedCount).toBe(0)
  })
  it('skips verified records, preserves combo context without a bundle and avoids empty writes', async () => {
    const record = historyRecord({ result: 'win', verifiedByLcu: true })
    expect(reconcileMatchHistoryRecords([record], [authoritativeSnapshot()]).records[0]).toBe(record)
    expect(reconcileMatchHistoryRecords([historyRecord()], [authoritativeSnapshot()]).records[0].goldenComboNames).toEqual(['旧错误连招'])
    expect(await reconcileLocalMatchHistory([authoritativeSnapshot()])).toBe(0)
    await expect(readFile(join(mocks.directory, 'match-history.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('serializes append/reconcile/clear and drops a canceled operation waiting in the queue', async () => {
    await writeFile(join(mocks.directory, 'match-history.json'), JSON.stringify([historyRecord({ gameId: '123' })]))
    const append = appendLocalMatchRecord(historyRecord({ gameId: '999' }))
    const reconcile = reconcileLocalMatchHistory([authoritativeSnapshot()])
    const clear = clearLocalMatchHistory()
    expect(await append).toBe(true)
    expect(await reconcile).toBe(1)
    expect((await clear).totalMatches).toBe(0)
    expect(await readLocalMatchHistory()).toEqual([])
    await appendLocalMatchRecord(historyRecord({ gameId: '123' }))
    let active = true
    const pending = reconcileLocalMatchHistory([authoritativeSnapshot()], bundle, () => active)
    active = false
    expect(await pending).toBe(0)
    expect((await readLocalMatchHistory())[0].verifiedByLcu).toBeUndefined()
  })
})
