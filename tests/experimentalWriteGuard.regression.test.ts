import { afterEach, expect, it, vi } from 'vitest'
import { ExperimentalAutomationController } from '../src/main/game/experimentalAutomationController'
import {
  clearHexBuddyItemSetsFromClient,
  HEXBUDDY_ITEM_SET_UID_PREFIX,
  syncHeroItemSetsToClient
} from '../src/main/game/experimentalPrepService'
import { DEFAULT_EXPERIMENTAL_CLIENT_WRITE } from '../src/shared/experimentalTypes'
import { readSeedBundle, verifiedMayhemMode } from './helpers/regressionFixtures'

vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('node:https', () => ({
  default: {
    request: () => {
      throw new Error('Unexpected LCU request')
    }
  }
}))

const bundle = readSeedBundle()
const creds = { port: '12345', token: 'offline-fixture' }
const prefs = {
  ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
  enabled: true,
  riskAcknowledged: true,
  enableAutoAccept: true,
  autoAcceptDelayMs: 2000,
  enableItemSets: true,
  autoSyncItemSetsOnHeroChange: true
}
const identity = { summonerId: 111, accountId: 222 }
const playerSet = { uid: 'player-custom' }
const legacyThirdPartySet = { title: 'WeGame Custom Set', blocks: [] }
const ownSet = { uid: HEXBUDDY_ITEM_SET_UID_PREFIX + '0' }
const existingSets = { accountId: 222, itemSets: [playerSet, ownSet] }
const offlineClient = {
  getCredentials: () => creds,
  getBundle: () => bundle,
  getChampSelectSnapshot: () => null,
  onFlowStateChanged: () => {}
}

afterEach(() => {
  vi.useRealTimers()
})

it.each([
  { label: 'failed request', existing: null },
  { label: 'missing list', existing: { accountId: 222 } },
  { label: 'non-array list', existing: { itemSets: 'invalid' } },
  { label: 'invalid entry', existing: { itemSets: [ownSet, null] } },
  { label: 'malformed account', existing: { ...existingSets, accountId: [222] } },
  { label: 'different account', existing: { ...existingSets, accountId: 333 } }
])(
  'blocks both sync and cleanup for an unreadable item-set snapshot ($label)',
  async ({ existing }) => {
    const transport = vi.fn(async () => ({ ok: true, statusCode: 204 }))
    const params = {
      prefs,
      creds,
      transport,
      readJson: async <T>(path: string) =>
        (path.endsWith('current-summoner') ? identity : existing) as T
    }
    const sync = await syncHeroItemSetsToClient({ ...params, bundle, heroId: '54' })
    const clear = await clearHexBuddyItemSetsFromClient(params)
    expect(transport).not.toHaveBeenCalled()
    expect(sync.ok).toBe(false)
    expect(clear.ok).toBe(false)
  }
)

it.each([
  { itemSets: [] },
  { itemSets: [playerSet] },
  { itemSets: [legacyThirdPartySet, { uid: '', title: 'Empty uid legacy set' }] }
])(
  'syncs a valid empty, populated, or legacy uid-less list and preserves player sets',
  async (existing) => {
    const result = await syncHeroItemSetsToClient({
      prefs,
      creds,
      bundle,
      heroId: '54',
      readJson: async (path) => (path.endsWith('current-summoner') ? identity : existing) as never,
      transport: async ({ method, body }) => {
        expect(method).toBe('PUT')
        const sets = (body as { itemSets: Array<{ uid?: string; title?: string }> }).itemSets
        expect(sets.map((entry) => entry.uid)).toContain(ownSet.uid)
        if (existing.itemSets.length) {
          expect(sets.length).toBeGreaterThanOrEqual(existing.itemSets.length + 1)
        }
        return { ok: true, statusCode: 204 }
      }
    })
    expect(result).toMatchObject({ ok: true, syncedCount: expect.any(Number) })
  }
)

const snap = {
  inChampSelect: true,
  gameId: '123',
  myHeroId: '54',
  allyHeroIds: ['54'],
  benchHeroIds: [],
  modeSupport: verifiedMayhemMode()
}

it.each([
  { change: 'none', patch: {}, writes: 1 },
  { change: 'master disabled', patch: { enabled: false }, writes: 0 },
  { change: 'feature disabled', patch: { enableItemSets: false }, writes: 0 },
  { change: 'auto sync disabled', patch: { autoSyncItemSetsOnHeroChange: false }, writes: 0 },
  { change: 'disabled then enabled', patch: { enabled: false }, writes: 0, restore: true }
])(
  'rechecks auto sync permission at PUT time after $change',
  async ({ restore, patch, writes }) => {
    vi.useFakeTimers()
    let currentPrefs = prefs
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let readingSets = false
    const transport = vi.fn(async () => ({ ok: true, statusCode: 204 }))
    const controller = new ExperimentalAutomationController({
      getPrefs: () => currentPrefs,
      ...offlineClient,
      getChampSelectSnapshot: () => snap,
      transport,
      readJson: async (_creds, path) => {
        if (path.endsWith('current-summoner')) return identity as never
        readingSets = true
        await gate
        return existingSets as never
      }
    })
    try {
      controller.onPhase('ChampSelect', creds)
      controller.onChampSelectUpdate(snap)
      await vi.advanceTimersByTimeAsync(1200)
      expect(readingSets).toBe(true)
      currentPrefs = { ...prefs, ...patch }
      controller.onPreferencesChanged()
      if (restore) {
        currentPrefs = prefs
        controller.onPreferencesChanged()
      }
      release()
      await vi.advanceTimersByTimeAsync(100)
      expect(transport).toHaveBeenCalledTimes(writes)
    } finally {
      release()
      controller.stop()
    }
  }
)

it.each([
  { action: 'sync', allowed: true },
  { action: 'clear', allowed: true },
  { action: 'sync', allowed: false },
  { action: 'clear', allowed: false }
])(
  'allows manual $action only if still authorized after GET (enabled: $allowed)',
  async ({ action, allowed }) => {
    let currentPrefs = { ...prefs, autoSyncItemSetsOnHeroChange: false }
    const transport = vi.fn(async () => ({ ok: true, statusCode: 204 }))
    const controller = new ExperimentalAutomationController({
      getPrefs: () => currentPrefs,
      ...offlineClient,
      getChampSelectSnapshot: () => snap,
      transport,
      readJson: async (_creds, path) => {
        if (path.endsWith('current-summoner')) return identity as never
        currentPrefs = { ...currentPrefs, enableItemSets: allowed }
        return existingSets as never
      }
    })
    const result = await (action === 'sync'
      ? controller.syncCurrentHeroItemSets()
      : controller.clearItemSets())
    expect(result.ok).toBe(allowed)
    expect(transport).toHaveBeenCalledTimes(allowed ? 1 : 0)
  }
)

it.each([false, true])(
  'keeps skip across ReadyCheck polls (missing details: %s), then accepts the next match',
  async (missed) => {
    vi.useFakeTimers()
    const ready = { state: 'InProgress', playerResponse: 'None', timer: 1 }
    const transport = vi.fn(async () => ({ ok: true, statusCode: 204 }))
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      ...offlineClient,
      transport,
      readJson: async () => ready as never
    })
    try {
      controller.onPhase('ReadyCheck', creds)
      controller.onReadyCheckUpdate(ready, creds)
      expect(controller.getFlowState().pendingAutoAcceptAt).not.toBeNull()
      expect(controller.skipPendingAutoAccept().ok).toBe(true)
      await vi.advanceTimersByTimeAsync(1500)
      controller.onPhase('ReadyCheck', creds)
      controller.onReadyCheckUpdate(missed ? null : { ...ready, timer: 2.5 }, creds)
      await vi.advanceTimersByTimeAsync(1500)
      controller.onPhase('ReadyCheck', creds)
      controller.onReadyCheckUpdate({ ...ready, timer: 4 }, creds)
      await vi.advanceTimersByTimeAsync(2100)
      expect(transport).not.toHaveBeenCalled()
      controller.onPhase('Matchmaking', creds)
      controller.onPhase('ReadyCheck', creds)
      await vi.advanceTimersByTimeAsync(2100)
      expect(transport).toHaveBeenCalledOnce()
    } finally {
      controller.stop()
    }
  }
)

it.each(['skip', 'missing', 'deleted'])(
  'skips the POST when the final ReadyCheck GET encounters %s',
  async (reason) => {
    vi.useFakeTimers()
    const transport = vi.fn(async () => ({ ok: true, statusCode: 204 }))
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      ...offlineClient,
      transport,
      readJson: async () => {
        if (reason === 'missing') return null
        if (reason === 'deleted')
          controller.onReadyCheckUpdate({ state: 'Deleted', playerResponse: 'None' }, creds)
        else controller.skipPendingAutoAccept()
        return { state: 'InProgress', playerResponse: 'None' } as never
      }
    })
    try {
      controller.onPhase('ReadyCheck', creds)
      await vi.advanceTimersByTimeAsync(2100)
      expect(transport).not.toHaveBeenCalled()
    } finally {
      controller.stop()
    }
  }
)

it.each(['PreEndOfGame', 'EndOfGame'])(
  're-checks preferences between asynchronous %s steps',
  async (phase) => {
    vi.useFakeTimers()
    let currentPrefs = {
      ...prefs,
      enableAutoSkipHonor: true,
      enableAutoPlayAgain: true,
      autoPlayAgainDelayMs: 3000
    }
    const posted: string[] = []
    const controller = new ExperimentalAutomationController({
      getPrefs: () => currentPrefs,
      ...offlineClient,
      readJson: async () => {
        currentPrefs = { ...currentPrefs, enabled: false }
        return { name: 'missions-celebration' } as never
      },
      transport: async ({ path }) => {
        posted.push(path)
        currentPrefs = { ...currentPrefs, enabled: false }
        return { ok: false, statusCode: 405 }
      }
    })
    try {
      controller.onPhase(phase, creds)
      await vi.advanceTimersByTimeAsync(3100)
      expect(posted).toEqual(phase === 'PreEndOfGame' ? [] : ['/lol-lobby/v2/play-again'])
    } finally {
      controller.stop()
    }
  }
)

it.each(['swap', 'lobby', 'deleted'])(
  'discards the old hero PUT after %s during the item-set GET',
  async (change) => {
    vi.useFakeTimers()
    const transport = vi.fn(async () => ({ ok: true, statusCode: 204 }))
    let current: typeof snap | null = snap
    let intercepted = false
    const controller = new ExperimentalAutomationController({
      ...offlineClient,
      getPrefs: () => prefs,
      getChampSelectSnapshot: () => current,
      transport,
      readJson: async (_creds, path) => {
        if (path.endsWith('current-summoner')) return identity as never
        if (!intercepted) {
          intercepted = true
          if (change === 'lobby') {
            controller.onPhase('Lobby', creds)
          } else {
            current = change === 'swap' ? { ...snap, myHeroId: '22', allyHeroIds: ['22'] } : null
            controller.onChampSelectUpdate(current)
          }
        }
        return existingSets as never
      }
    })
    try {
      controller.onPhase('ChampSelect', creds)
      controller.onChampSelectUpdate(snap)
      await vi.advanceTimersByTimeAsync(1200)
      expect(intercepted).toBe(true)
      expect(transport).not.toHaveBeenCalled()
      if (change === 'swap') {
        await vi.advanceTimersByTimeAsync(1200)
        expect(transport).toHaveBeenCalledOnce()
        expect(transport).toHaveBeenCalledWith(
          expect.objectContaining({
            body: expect.objectContaining({
              itemSets: expect.arrayContaining([
                expect.objectContaining({ associatedChampions: [22] })
              ])
            })
          })
        )
      }
    } finally {
      controller.stop()
    }
  }
)
