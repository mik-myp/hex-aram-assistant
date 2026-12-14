import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MatchHistoryReconciler } from '../src/main/data/matchHistoryReconciler'
import { lcuCredentials, lcuHistoryDetail, lcuHistorySummary, localIdentity } from './helpers/lcuHistoryFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

function setup() {
  const read = vi.fn(async (_credentials: unknown, path: string): Promise<unknown> => {
    if (path === '/lol-summoner/v1/current-summoner') return { ...localIdentity, summonerName: 'PRIVATE-NAME' }
    if (path.includes('/current-summoner/matches')) return { games: { games: [lcuHistorySummary()] } }
    return lcuHistoryDetail()
  })
  const deps = { read, getBundle: () => readSeedBundle(), reconcile: vi.fn().mockResolvedValue(1),
    hasUnverifiedRecords: vi.fn().mockResolvedValue(true), isBlocked: vi.fn(() => false), onReconciled: vi.fn(), log: vi.fn() }
  const reconciler = new MatchHistoryReconciler(deps)
  cleanup.push(() => reconciler.stop())
  return { reconciler, ...deps }
}
const cleanup: Array<() => void> = []
const historyReads = (read: ReturnType<typeof setup>['read']) => read.mock.calls.filter(([, path]) => path.includes('/current-summoner/matches'))
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-11T10:00:00+08:00')) })
afterEach(() => { for (const dispose of cleanup.splice(0)) dispose(); vi.useRealTimers() })

describe('v1.0.3 local settlement lifecycle', () => {
  it('backfills ten on first safe LCU connection once, with no external requests or preference dependency', async () => {
    const s = setup(), external = vi.fn()
    vi.stubGlobal('fetch', external)
    try {
      s.reconciler.onPhase('Lobby', lcuCredentials)
      s.reconciler.onPhase('Lobby', lcuCredentials)
      await s.reconciler.flush()
      expect(s.hasUnverifiedRecords).toHaveBeenCalledOnce()
      expect(historyReads(s.read)[0][1]).toContain('endIndex=10')
      expect(s.reconcile).toHaveBeenCalledOnce()
      expect(s.reconcile.mock.calls[0][0][0].pickedAugmentIds).toEqual(['1329', '1048', '2157'])
      expect(JSON.stringify(s.reconcile.mock.calls) + JSON.stringify(s.log.mock.calls)).not.toMatch(/PRIVATE|puuid|summonerName|accountId|riotId/)
      expect(s.onReconciled).toHaveBeenCalledOnce()
      s.reconciler.onPhase('None', lcuCredentials); s.reconciler.onPhase('Lobby', lcuCredentials)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(historyReads(s.read)).toHaveLength(1)
      expect(external).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })
  it('skips startup without old records and waits for actual credentials and safe phases', async () => {
    const s = setup()
    s.hasUnverifiedRecords.mockResolvedValue(false)
    s.reconciler.onPhase(null, null); await s.reconciler.flush()
    s.reconciler.onPhase('ChampSelect', lcuCredentials); await s.reconciler.flush()
    expect(s.hasUnverifiedRecords).not.toHaveBeenCalled()
    s.reconciler.onPhase('None', lcuCredentials); await s.reconciler.flush()
    expect(s.hasUnverifiedRecords).toHaveBeenCalledOnce()
    expect(s.read).not.toHaveBeenCalled()
  })
  it.each(['records', 'identity', 'history', 'history-null', 'detail', 'detail-null'])('retries startup on the next safe poll after a transient %s failure', async boundary => {
    const s = setup(), read = s.read.getMockImplementation()!
    if (boundary === 'records') s.hasUnverifiedRecords.mockRejectedValueOnce(new Error('Transient local read failure'))
    else {
      let failed = false
      s.read.mockImplementation(async (credentials, path) => {
        const target = boundary === 'identity' ? path === '/lol-summoner/v1/current-summoner' :
          boundary.startsWith('detail') ? path.includes('/v1/games/') : path.includes('/current-summoner/matches')
        if (!failed && target) {
          failed = true
          if (boundary.endsWith('-null')) return null
          throw new Error('PRIVATE transient LCU failure')
        }
        return read(credentials, path)
      })
    }
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await s.reconciler.flush()
    expect(s.reconcile).not.toHaveBeenCalled()
    expect(s.log).toHaveBeenCalledWith('Local match reconciliation unavailable; retaining local history')
    const attempts = s.hasUnverifiedRecords.mock.calls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.hasUnverifiedRecords).toHaveBeenCalledTimes(attempts)
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await s.reconciler.flush()
    expect(s.hasUnverifiedRecords).toHaveBeenCalledTimes(2)
    expect(s.reconcile).toHaveBeenCalledOnce()
    expect(s.onReconciled).toHaveBeenCalledOnce()
    s.reconciler.onPhase('None', lcuCredentials)
    await s.reconciler.flush()
    expect(s.hasUnverifiedRecords).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(s.log.mock.calls)).not.toMatch(/PRIVATE/)
  })
  it('delays settlement five seconds and follows empty results fifteen then thirty-five seconds later', async () => {
    const s = setup()
    s.reconcile.mockResolvedValue(0)
    s.reconciler.onPhase('InProgress', lcuCredentials)
    s.reconciler.onPhase('PreEndOfGame', lcuCredentials)
    s.reconciler.onPhase('WaitingForStats', lcuCredentials)
    s.reconciler.onPhase('EndOfGame', lcuCredentials)
    await vi.advanceTimersByTimeAsync(4999)
    expect(s.read).not.toHaveBeenCalled()
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(1)
    expect(historyReads(s.read)[0][1]).toContain('endIndex=5')
    expect(s.reconcile).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(14999)
    expect(s.reconcile).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(s.reconcile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(34_999)
    expect(s.reconcile).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(s.reconcile).toHaveBeenCalledTimes(3)
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.reconcile).toHaveBeenCalledTimes(3)
    expect(s.onReconciled).not.toHaveBeenCalled()
  })
  it('does not follow up after a successful settlement, and tracks the next game independently', async () => {
    const s = setup()
    for (let match = 0; match < 2; match++) {
      s.reconciler.onPhase('Reconnect', lcuCredentials); s.reconciler.onPhase('EndOfGame', lcuCredentials)
      await vi.advanceTimersByTimeAsync(60_000)
    }
    expect(s.reconcile).toHaveBeenCalledTimes(2)
    expect(s.onReconciled).toHaveBeenCalledTimes(2)
  })
  it.each(['InProgress', 'ChampSelect', 'suspend', 'stop', 'disconnect'])('cancels delayed and in-flight scans on %s', async action => {
    const apply = (s: ReturnType<typeof setup>) => {
      if (action === 'suspend') s.reconciler.suspend()
      else if (action === 'stop') s.reconciler.stop()
      else s.reconciler.onPhase(action === 'disconnect' ? null : action, action === 'disconnect' ? null : lcuCredentials)
    }
    const delayed = setup()
    delayed.reconciler.onPhase('InProgress', lcuCredentials); delayed.reconciler.onPhase('EndOfGame', lcuCredentials)
    apply(delayed)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(delayed.read).not.toHaveBeenCalled()
    const s = setup()
    let resolve!: (raw: unknown) => void
    s.read.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.read).toHaveBeenCalledOnce()
    apply(s); resolve(localIdentity)
    await s.reconciler.flush()
    expect(s.reconcile).not.toHaveBeenCalled()
    expect(s.read).toHaveBeenCalledOnce()
    expect(s.onReconciled).not.toHaveBeenCalled()
  })
  it('cancels at an awaited detail read and at the queued persistence guard without broadcasting stale results', async () => {
    const s = setup()
    let resolveDetail!: (raw: unknown) => void
    s.read.mockImplementation(async (_creds, path) => {
      if (path === '/lol-summoner/v1/current-summoner') return localIdentity
      if (path.includes('/current-summoner/matches')) return { games: { games: [lcuHistorySummary()] } }
      return new Promise(done => { resolveDetail = done })
    })
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(0)
    s.reconciler.suspend(); resolveDetail(lcuHistoryDetail())
    await s.reconciler.flush()
    expect(s.reconcile).not.toHaveBeenCalled()
    const queued = setup()
    let finish!: (count: number) => void
    queued.reconcile.mockImplementation(() => new Promise(done => { finish = done }))
    queued.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(0)
    const guard = queued.reconcile.mock.calls[0][2] as () => boolean
    expect(guard()).toBe(true)
    queued.reconciler.suspend()
    expect(guard()).toBe(false)
    finish(1)
    await queued.reconciler.flush()
    expect(queued.onReconciled).not.toHaveBeenCalled()
    expect(queued.log).not.toHaveBeenCalled()
  })
  it('resumes after blocked end-of-game polls and never concurrently enters a scan', async () => {
    const s = setup()
    s.reconciler.onPhase('InProgress', lcuCredentials)
    s.isBlocked.mockReturnValue(true)
    s.reconciler.onPhase('EndOfGame', lcuCredentials)
    s.isBlocked.mockReturnValue(false)
    s.reconciler.onPhase('EndOfGame', lcuCredentials)
    await vi.advanceTimersByTimeAsync(5000)
    expect(historyReads(s.read)[0][1]).toContain('endIndex=5')
    expect(s.reconcile).toHaveBeenCalledOnce()
  })
  it('serializes a new settlement behind a canceled scan even across a credential change', async () => {
    const s = setup()
    let resolve!: (raw: unknown) => void
    s.read.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.read).toHaveBeenCalledOnce()
    const newCredentials = { port: '12346', token: 'PRIVATE-NEW-TOKEN' }
    s.reconciler.onPhase('InProgress', newCredentials)
    s.reconciler.onPhase('EndOfGame', newCredentials)
    await vi.advanceTimersByTimeAsync(5000)
    expect(s.read).toHaveBeenCalledOnce()
    resolve(localIdentity)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.read).toHaveBeenCalledTimes(5)
    expect(s.read.mock.calls.slice(1).every(([creds]) => creds === newCredentials)).toBe(true)
    expect(historyReads(s.read)[0][1]).toContain('endIndex=5')
    expect(s.reconcile).toHaveBeenCalledOnce()
    expect(s.onReconciled).toHaveBeenCalledOnce()
  })
  it('logs only a fixed category on failures and allows only two settlement followups', async () => {
    const s = setup()
    s.read.mockRejectedValue(new Error('PRIVATE-PUUID PRIVATE-NAME PRIVATE-TOKEN'))
    s.reconciler.onPhase('InProgress', lcuCredentials); s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.read).toHaveBeenCalledTimes(3)
    expect(s.log).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(s.log.mock.calls)).not.toMatch(/PRIVATE/)
    s.reconciler.onPhase('Lobby', lcuCredentials)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.read).toHaveBeenCalledTimes(3)
  })
})
