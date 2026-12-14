import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lcuCredentials, lcuHistoryDetail, lcuHistorySummary, localIdentity, historyRecord } from './helpers/lcuHistoryFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  getBundle: vi.fn(), read: vi.fn(), records: vi.fn(), reconcile: vi.fn(), log: vi.fn(), hasWindow: vi.fn(() => false)
}))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime, syncService: { getBundle: mocks.getBundle } }))
vi.mock('../src/main/game/lcuReadOnly', () => ({ lcuReadOnlyGet: mocks.read }))
vi.mock('../src/main/game/windowTracker', () => ({ hasActiveGameWindow: mocks.hasWindow }))
vi.mock('../src/main/data/matchHistoryStore', () => ({ readLocalMatchHistory: mocks.records, reconcileLocalMatchHistory: mocks.reconcile }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))

beforeEach(() => {
  vi.useFakeTimers(); vi.resetModules(); vi.clearAllMocks()
  Object.assign(mocks.runtime, { isQuitting: false, latestLive: null, gameState: { connectionMode: 'disconnected' },
    currentPrefs: { enableCnStatsContribution: false }, mainWindow: null, hudWindow: null })
  mocks.hasWindow.mockReturnValue(false)
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.records.mockResolvedValue([historyRecord()])
  mocks.reconcile.mockResolvedValue(1)
  mocks.read.mockImplementation(async (_credentials: unknown, path: string) => {
    if (path === '/lol-summoner/v1/current-summoner') return { ...localIdentity, summonerName: 'PRIVATE-NAME' }
    if (path.includes('/current-summoner/matches')) return { games: { games: [lcuHistorySummary()] } }
    return lcuHistoryDetail()
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('v1.0.3 local history runtime wiring', () => {
  it('reconciles with contribution disabled using only LCU GET and notifies both surviving windows without payload', async () => {
    const external = vi.fn(); vi.stubGlobal('fetch', external)
    const mainSend = vi.fn(), hudSend = vi.fn()
    Object.assign(mocks.runtime, { mainWindow: { isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: mainSend } }, hudWindow: { isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: hudSend } } })
    const { matchHistoryReconciler } = await import('../src/main/data/matchHistoryReconcilerRuntime')
    try {
      matchHistoryReconciler.onPhase('Lobby', lcuCredentials)
      await matchHistoryReconciler.flush()
      expect(mocks.reconcile).toHaveBeenCalledOnce()
      expect(mocks.reconcile.mock.calls[0][0][0]).toMatchObject({ pickedAugmentIds: ['1329', '1048', '2157'] })
      expect(mocks.read.mock.calls.map(([, path]) => path)).toEqual(['/lol-summoner/v1/current-summoner',
        '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=10', '/lol-match-history/v1/games/123'])
      expect(mocks.read.mock.calls.every(([, , timeout]) => timeout === 12_000)).toBe(true)
      expect(mainSend).toHaveBeenCalledExactlyOnceWith('history:updated')
      expect(hudSend).toHaveBeenCalledExactlyOnceWith('history:updated')
      expect(JSON.stringify(mocks.reconcile.mock.calls) + JSON.stringify(mocks.log.mock.calls) +
        JSON.stringify(mainSend.mock.calls)).not.toMatch(/PRIVATE|puuid|summonerName|riotId|summonerId|accountId/)
      expect(external).not.toHaveBeenCalled()
    } finally { matchHistoryReconciler.stop() }
  })
  it.each(['window', 'live', 'mode', 'quit'])('blocks reconciliation while %s is active', async blocked => {
    if (blocked === 'window') mocks.hasWindow.mockReturnValue(true)
    if (blocked === 'live') Object.assign(mocks.runtime, { latestLive: { inGame: true } })
    if (blocked === 'mode') mocks.runtime.gameState.connectionMode = 'live-in-game'
    if (blocked === 'quit') mocks.runtime.isQuitting = true
    const { matchHistoryReconciler } = await import('../src/main/data/matchHistoryReconcilerRuntime')
    try {
      matchHistoryReconciler.onPhase('Lobby', lcuCredentials)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(mocks.read).not.toHaveBeenCalled()
      expect(mocks.reconcile).not.toHaveBeenCalled()
    } finally { matchHistoryReconciler.stop() }
  })
  it('retries old unknown records even if an earlier version marked them verified', async () => {
    mocks.records.mockResolvedValue([historyRecord({ verifiedByLcu: true })])
    const { matchHistoryReconciler } = await import('../src/main/data/matchHistoryReconcilerRuntime')
    try {
      matchHistoryReconciler.onPhase('Lobby', lcuCredentials)
      await matchHistoryReconciler.flush()
      expect(mocks.read).toHaveBeenCalled()
      expect(mocks.reconcile).toHaveBeenCalledOnce()
    } finally { matchHistoryReconciler.stop() }
  })
  it('skips destroyed windows and isolates a teardown send failure from the other window', async () => {
    const send = vi.fn()
    Object.assign(mocks.runtime, { mainWindow: { isDestroyed: () => false, webContents: {
      isDestroyed: () => false, send: () => { throw new Error('PRIVATE-NAME') } } },
    hudWindow: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send } } })
    const { matchHistoryReconciler } = await import('../src/main/data/matchHistoryReconcilerRuntime')
    try {
      matchHistoryReconciler.onPhase('Lobby', lcuCredentials); await matchHistoryReconciler.flush()
      expect(send).toHaveBeenCalledExactlyOnceWith('history:updated')
      expect(mocks.log).toHaveBeenCalledWith('HISTORY', 'History notification skipped during window teardown')
      expect(JSON.stringify(mocks.log.mock.calls)).not.toContain('PRIVATE')
      Object.assign(mocks.runtime, { mainWindow: { isDestroyed: () => true },
        hudWindow: { isDestroyed: () => false, webContents: { isDestroyed: () => true, send } } })
      matchHistoryReconciler.onPhase('InProgress', lcuCredentials); matchHistoryReconciler.onPhase('EndOfGame', lcuCredentials)
      await vi.advanceTimersByTimeAsync(5000)
      expect(send).toHaveBeenCalledOnce()
    } finally { matchHistoryReconciler.stop() }
  })
})
