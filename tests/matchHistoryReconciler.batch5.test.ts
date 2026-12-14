import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalMatchHistoryRecord } from '../src/shared/types'
import type { LcuAuthoritativeMatchSnapshot } from '../src/main/data/matchHistoryStore'
import { reconcileMatchHistoryRecords } from '../src/main/data/matchHistoryStore'
import { MatchHistoryReconciler } from '../src/main/data/matchHistoryReconciler'
import { historyRecord, lcuCredentials, lcuHistoryDetail, lcuHistorySummary, localIdentity } from './helpers/lcuHistoryFixtures'
import { eogFixture } from './helpers/lcuEog.batch5'
vi.mock('electron', () => ({ app: {} }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))

function setup() {
  const state = { records: [historyRecord()] as LocalMatchHistoryRecord[], historyReady: true, eog: null as unknown,
    blocked: false, historyError: false }
  const read = vi.fn(async (_credentials: unknown, path: string): Promise<unknown> => {
    if (path === '/lol-end-of-game/v1/eog-stats-block') return state.eog
    if (path === '/lol-summoner/v1/current-summoner') return localIdentity
    if (path.includes('/current-summoner/matches')) {
      if (state.historyError) throw new Error('PRIVATE unavailable')
      return { games: { games: state.historyReady ? [lcuHistorySummary()] : [] } }
    }
    return lcuHistoryDetail()
  })
  const reconcile = vi.fn(async (snapshots: readonly LcuAuthoritativeMatchSnapshot[], _bundle: unknown, guard?: () => boolean) => {
    if (guard && !guard()) return 0
    const result = reconcileMatchHistoryRecords(state.records, snapshots)
    state.records = result.records
    return result.updatedCount
  })
  const deps = { read, reconcile, getBundle: () => null, hasUnverifiedRecords: vi.fn(async () =>
    state.records.some(record => record.verifiedByLcu !== true)), isBlocked: () => state.blocked, onReconciled: vi.fn(), log: vi.fn() }
  const reconciler = new MatchHistoryReconciler(deps)
  cleanup.push(() => reconciler.stop())
  return { state, reconciler, ...deps }
}
const cleanup: Array<() => void> = []
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(historyRecord().endedAt)) })
afterEach(() => { cleanup.splice(0).forEach(dispose => dispose()); vi.useRealTimers() })

describe('Batch 5C settlement lifecycle completion', () => {
  it('retains match intent through EndOfGame -> None and through immediate requeue cancellation', async () => {
    for (const requeue of [false, true]) {
      const s = setup()
      s.reconciler.onPhase('InProgress', lcuCredentials)
      s.reconciler.onPhase('EndOfGame', lcuCredentials)
      await vi.advanceTimersByTimeAsync(2000)
      s.reconciler.onPhase(requeue ? 'Matchmaking' : 'None', lcuCredentials)
      if (requeue) {
        await vi.advanceTimersByTimeAsync(60_000)
        expect(s.read).not.toHaveBeenCalled()
        s.reconciler.onPhase('Lobby', lcuCredentials)
      }
      await vi.advanceTimersByTimeAsync(5000)
      expect(s.state.records[0]).toMatchObject({ result: 'win', verifiedByLcu: true })
      expect(s.onReconciled).toHaveBeenCalledOnce()
    }
  })
  it.each([false, true])('uses immediate EoG when history is delayed or unavailable (error=%s)', async historyError => {
    const s = setup()
    s.state.eog = eogFixture(); s.state.historyReady = false; s.state.historyError = historyError
    s.reconciler.onPhase('InProgress', lcuCredentials); s.reconciler.onPhase('EndOfGame', lcuCredentials)
    await vi.advanceTimersByTimeAsync(5000)
    expect(s.read.mock.calls[0][1]).toBe('/lol-end-of-game/v1/eog-stats-block')
    expect(s.state.records[0]).toMatchObject({ gameId: '123', result: 'win', kills: 12, verifiedByLcu: true })
    expect(JSON.stringify(s.state.records) + JSON.stringify(s.log.mock.calls) + JSON.stringify(s.reconcile.mock.calls))
      .not.toMatch(/PRIVATE|puuid|summonerName|riotId|summonerId|accountId/)
  })
  it('prefers complete history details for the same EoG game and deduplicates snapshots', async () => {
    const s = setup(); s.state.eog = eogFixture()
    s.reconciler.onPhase('InProgress', lcuCredentials); s.reconciler.onPhase('EndOfGame', lcuCredentials)
    await vi.advanceTimersByTimeAsync(5000)
    expect(s.reconcile.mock.calls[0][0]).toHaveLength(1)
    expect(s.state.records[0].allyHeroIds).toEqual(['30', '31', '22', '33', '34'])
  })
  it('wakes after a late local append even after startup confirmed an empty history', async () => {
    const s = setup(); s.state.records = []
    s.reconciler.onPhase('None', lcuCredentials); await s.reconciler.flush()
    expect(s.read).not.toHaveBeenCalled()
    s.state.records.push(historyRecord())
    s.reconciler.onLocalRecordSaved(); await vi.advanceTimersByTimeAsync(0)
    expect(s.state.records[0]).toMatchObject({ result: 'win', verifiedByLcu: true })
  })
  it('wakes immediately when live-game blocking clears and defers saved records during matchmaking', async () => {
    const s = setup()
    s.reconciler.onPhase('InProgress', lcuCredentials)
    s.state.blocked = true; s.reconciler.onPhase('EndOfGame', lcuCredentials)
    s.reconciler.onLocalRecordSaved(); await vi.advanceTimersByTimeAsync(5000)
    expect(s.read).not.toHaveBeenCalled()
    s.state.blocked = false; s.reconciler.requestReconcile(); await vi.advanceTimersByTimeAsync(0)
    expect(s.state.records[0].verifiedByLcu).toBe(true)
    s.state.records = [historyRecord({ id: 'late' })]
    s.reconciler.onPhase('Matchmaking', lcuCredentials); s.reconciler.onLocalRecordSaved()
    s.reconciler.onPhase('Lobby', lcuCredentials); await vi.advanceTimersByTimeAsync(5000)
    expect(s.state.records[0].verifiedByLcu).toBe(true)
  })
  it('preserves a record-saved wakeup that races with an older no-records check', async () => {
    const s = setup(); s.state.records = []
    let finish!: (hasRecords: boolean) => void
    s.hasUnverifiedRecords.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    s.reconciler.onPhase('Lobby', lcuCredentials)
    s.state.records.push(historyRecord()); s.reconciler.onLocalRecordSaved()
    finish(false); await s.reconciler.flush(); await vi.advanceTimersByTimeAsync(0)
    expect(s.state.records[0].verifiedByLcu).toBe(true)
  })
  it('follows at 5s, then +15s, then +35s and stops after final success', async () => {
    const s = setup(); s.state.historyReady = false
    const historyReads = () => s.read.mock.calls.filter(([, path]) => path.includes('/current-summoner/matches')).length
    s.reconciler.onPhase('InProgress', lcuCredentials); s.reconciler.onPhase('None', lcuCredentials)
    await vi.advanceTimersByTimeAsync(4999); expect(historyReads()).toBe(0)
    await vi.advanceTimersByTimeAsync(1); expect(historyReads()).toBe(1)
    s.reconciler.onPhase('None', lcuCredentials)
    await vi.advanceTimersByTimeAsync(15_000); expect(historyReads()).toBe(2)
    await vi.advanceTimersByTimeAsync(34_999); expect(historyReads()).toBe(2)
    s.state.historyReady = true
    await vi.advanceTimersByTimeAsync(1); expect(historyReads()).toBe(3)
    expect(s.state.records[0].verifiedByLcu).toBe(true)
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(120_000); expect(historyReads()).toBe(3)
  })
  it('keeps an unknown EoG result eligible for later history correction', async () => {
    const s = setup(), eog = eogFixture()
    eog.teams = []; eog.localPlayer.stats.WIN = 0
    s.state.eog = eog; s.state.historyReady = false
    s.reconciler.onPhase('InProgress', lcuCredentials); s.reconciler.onPhase('EndOfGame', lcuCredentials)
    await vi.advanceTimersByTimeAsync(5000)
    expect(s.state.records[0].verifiedByLcu).toBe(false)
    s.state.historyReady = true
    await vi.advanceTimersByTimeAsync(15_000)
    expect(s.state.records[0]).toMatchObject({ result: 'win', verifiedByLcu: true })
  })
})
