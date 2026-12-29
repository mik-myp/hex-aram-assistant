import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildConfigBackupJson,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  parseConfigBackupJson,
  sanitizeUserPreferences
} from '../src/shared/configSchema'
import {
  DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
  type ExperimentalClientWritePreferences
} from '../src/shared/experimentalTypes'
import { lcuExperimentalWrite } from '../src/main/game/lcuExperimentalWrite'
import {
  buildHeroItemSetPayloads,
  clearHexBuddyItemSetsFromClient,
  HEXBUDDY_ITEM_SET_UID_PREFIX,
  isItemSetOrderSatisfied,
  mergeHeroItemSets,
  PRIMARY_SORTRANK_BASE,
  resolveRecommendedSpellIds,
  syncHeroItemSetsToClient
} from '../src/main/game/experimentalPrepService'
import { ExperimentalAutomationController } from '../src/main/game/experimentalAutomationController'
import type { LcuChampSelectSnapshot } from '../src/main/game/lcuWatcher'
import { isChampSelectDiagnosticLine } from '../src/main/logger/diagnosticLogSelection'
import { readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()
const creds = { port: '54321', token: 'secret-token' }

function enabledExpPrefs(
  patch: Partial<ExperimentalClientWritePreferences> = {}
): ExperimentalClientWritePreferences {
  return {
    ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
    enabled: true,
    riskAcknowledged: true,
    ...patch
  }
}

describe('Stage 2: Experimental preferences sanitization & import security', () => {
  it('enforces risk acknowledgments and resets all experimental switches on config backup import', () => {
    const unacked = sanitizeUserPreferences({
      experimentalClientWrite: {
        enabled: true,
        riskAcknowledged: false,
        enableBenchInstantSwap: true,
        benchInstantSwapAcknowledged: false,
        enableBenchAutoSnipe: true,
        benchAutoSnipeAcknowledged: false
      }
    })
    expect(unacked.experimentalClientWrite?.enabled).toBe(false)
    expect(unacked.experimentalClientWrite?.enableBenchInstantSwap).toBe(false)
    expect(unacked.experimentalClientWrite?.enableBenchAutoSnipe).toBe(false)

    const exported = buildConfigBackupJson(
      {
        ...DEFAULT_USER_PREFERENCES,
        experimentalClientWrite: enabledExpPrefs({
          enableSpellSync: true,
          enableBenchInstantSwap: true,
          benchInstantSwapAcknowledged: true,
          enableBenchAutoSnipe: true,
          benchAutoSnipeAcknowledged: true
        })
      },
      DEFAULT_APP_SETTINGS
    )
    const imported = parseConfigBackupJson(exported)
    expect(imported.prefs.experimentalClientWrite).toEqual(DEFAULT_EXPERIMENTAL_CLIENT_WRITE)
  })
})

describe('Stage 2: Main-process physical hard-gate for non-GET LCU writes', () => {
  it('blocks any non-GET LCU write without calling transport when master or feature flag is off', async () => {
    const transport = vi.fn()
    const res1 = await lcuExperimentalWrite({
      creds,
      prefs: DEFAULT_EXPERIMENTAL_CLIENT_WRITE,
      feature: 'spell-sync',
      path: '/lol-champ-select/v1/session/my-selection',
      method: 'PATCH',
      body: { spell1Id: 4, spell2Id: 32 },
      transport
    })
    expect(res1.ok).toBe(false)
    expect(res1.errorCode).toBe('EXPERIMENTAL_DISABLED')
    expect(transport).not.toHaveBeenCalled()

    const res2 = await lcuExperimentalWrite({
      creds,
      prefs: enabledExpPrefs({ enableBenchInstantSwap: true, benchInstantSwapAcknowledged: false }),
      feature: 'bench-instant-swap',
      path: '/lol-champ-select/v1/session/bench/swap/54',
      method: 'POST',
      transport
    })
    expect(res2.ok).toBe(false)
    expect(res2.errorCode).toBe('FEATURE_DISABLED')
    expect(transport).not.toHaveBeenCalled()
  })
})

describe('Stage 2: L1 Recommended spells & multi-archetype item sets (Presentation A + WeGame coexistence)', () => {
  it('places Flash on the player preferred D/F slot when Flash is in the recommendation', () => {
    const dSlot = resolveRecommendedSpellIds(seed, '54', 'D')
    const fSlot = resolveRecommendedSpellIds(seed, '54', 'F')
    if (dSlot.spellIds.includes(4)) {
      expect(dSlot.spellIds[0]).toBe(4)
      expect(fSlot.spellIds[1]).toBe(4)
    }
  })

  it('merges multi-archetype HexBuddy item sets while preserving WeGame & custom sets and respecting default focus', async () => {
    const heroSets = buildHeroItemSetPayloads(seed, '54')
    expect(heroSets.length).toBeGreaterThanOrEqual(1)
    expect(heroSets[0].uid).toBe(`${HEXBUDDY_ITEM_SET_UID_PREFIX}0`)

    const existing = {
      accountId: 888,
      timestamp: 100,
      itemSets: [
        { uid: 'wegame-recommended-1', title: 'WeGame 推荐出装', priority: true, sortrank: 0 },
        { uid: `${HEXBUDDY_ITEM_SET_UID_PREFIX}0`, title: '旧 HexBuddy 方案', sortrank: 1 },
        { uid: 'player-custom-1', title: '我的自定义方案', priority: false, sortrank: 2 }
      ]
    }

    const focused = mergeHeroItemSets(existing, heroSets, true)
    expect(focused.removedCount).toBe(1)
    expect(focused.envelope.itemSets[0].uid).toBe(`${HEXBUDDY_ITEM_SET_UID_PREFIX}0`)
    expect(focused.envelope.itemSets[0].priority).toBe(true)
    const focusedWeGame = focused.envelope.itemSets.find((s) => s.uid === 'wegame-recommended-1')
    expect(focusedWeGame?.priority).toBe(false)
    // LoL in-game shop sorts item sets by sortrank DESCENDING (higher = top)
    expect(focused.envelope.itemSets[0].sortrank).toBeGreaterThan(focusedWeGame!.sortrank)
    if (heroSets.length >= 2) {
      expect(focused.envelope.itemSets[0].sortrank).toBeGreaterThan(
        focused.envelope.itemSets[1].sortrank
      )
    }
    expect(focused.envelope.itemSets.map((s) => s.uid)).toContain('wegame-recommended-1')
    expect(focused.envelope.itemSets.map((s) => s.uid)).toContain('player-custom-1')

    const nonFocused = mergeHeroItemSets(existing, heroSets, false)
    expect(nonFocused.envelope.itemSets[0].uid).toBe('wegame-recommended-1')
    expect(nonFocused.envelope.itemSets[0].priority).toBe(true)
    const nonFocusedHex = nonFocused.envelope.itemSets.filter((s) =>
      s.uid.startsWith(HEXBUDDY_ITEM_SET_UID_PREFIX)
    )
    expect(nonFocusedHex.every((s) => s.priority === false)).toBe(true)
    expect(nonFocused.envelope.itemSets[0].sortrank).toBeGreaterThan(nonFocusedHex[0].sortrank)
    expect(nonFocused.envelope.itemSets.at(-1)?.uid.startsWith(HEXBUDDY_ITEM_SET_UID_PREFIX)).toBe(
      true
    )

    const writes: Array<{ path: string; method: string; body?: unknown }> = []
    const prefs = enabledExpPrefs({ enableItemSets: true, focusItemSetByDefault: true })
    const readJson = vi.fn(async (path: string) => {
      if (path === '/lol-summoner/v1/current-summoner') return { summonerId: 777 }
      if (path === '/lol-item-sets/v1/item-sets/777/sets') return existing
      return null
    })
    const transport = vi.fn(async (req) => {
      writes.push({ path: req.path, method: req.method, body: req.body })
      return { ok: true, statusCode: 204 }
    })

    const syncRes = await syncHeroItemSetsToClient({
      creds,
      prefs,
      bundle: seed,
      heroId: '54',
      readJson: readJson as <T>(path: string) => Promise<T | null>,
      transport
    })
    expect(syncRes.ok).toBe(true)
    expect(writes).toHaveLength(1)
    expect(writes[0].method).toBe('PUT')

    const clearRes = await clearHexBuddyItemSetsFromClient({
      creds,
      prefs,
      readJson: readJson as <T>(path: string) => Promise<T | null>,
      transport
    })
    expect(clearRes.ok).toBe(true)
    const clearedBody = writes[1].body as { itemSets: Array<{ uid: string }> }
    expect(clearedBody.itemSets.map((s) => s.uid)).toEqual([
      'wegame-recommended-1',
      'player-custom-1'
    ])
  })

  it('auto-syncs recommended summoner spells once per hero change, skips already matched spells, and respects manual overrides', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string; body?: unknown }> = []
    const prefs = enabledExpPrefs({
      enableSpellSync: true,
      autoSyncSpellsOnHeroChange: true,
      flashSlot: 'D'
    })
    const expected54 = resolveRecommendedSpellIds(seed, '54', 'D').spellIds
    const expected22 = resolveRecommendedSpellIds(seed, '22', 'D').spellIds
    let currentSnap: LcuChampSelectSnapshot = {
      inChampSelect: true,
      gameId: '2001',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '2001',
        ruleset: 'unverified',
        reason: 'test'
      },
      myHeroId: '54',
      mySpellIds: [14, 1],
      allyHeroIds: ['54'],
      benchHeroIds: ['22'],
      timerPhase: 'FINALIZATION'
    }
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => currentSnap,
      onFlowStateChanged: () => {},
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method, body: req.body })
        return { ok: true, statusCode: 204 }
      }
    })

    // First hero selection triggers auto spell sync after debounce
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(700)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toEqual({
      path: '/lol-champ-select/v1/session/my-selection',
      method: 'PATCH',
      body: { spell1Id: expected54[0], spell2Id: expected54[1] }
    })

    // Player manually edits spells in client on same hero -> controller does NOT overwrite!
    currentSnap = { ...currentSnap, mySpellIds: [4, 7] }
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(1000)
    expect(writes).toHaveLength(1)

    // Switching to another hero whose spells ALREADY match -> skips unnecessary PATCH
    currentSnap = { ...currentSnap, myHeroId: '22', mySpellIds: [...expected22] }
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(1000)
    expect(writes).toHaveLength(1)

    // Switching to another hero during GAME_STARTING -> does not fire PATCH
    currentSnap = {
      ...currentSnap,
      myHeroId: '99',
      mySpellIds: [14, 1],
      timerPhase: 'GAME_STARTING'
    }
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(1000)
    expect(writes).toHaveLength(1)

    controller.stop()
    vi.useRealTimers()
  })

  it('re-asserts HexBuddy/WeGame item-set ordering once on GAME_STARTING so WeGame lock-in writes do not steal top slot', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string; body?: unknown }> = []
    const prefs = enabledExpPrefs({
      enableItemSets: true,
      autoSyncItemSetsOnHeroChange: true,
      focusItemSetByDefault: true
    })
    let currentSnap: LcuChampSelectSnapshot = {
      inChampSelect: true,
      gameId: '2002',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '2002',
        ruleset: 'unverified',
        reason: 'test'
      },
      myHeroId: '54',
      allyHeroIds: ['54'],
      benchHeroIds: [],
      timerPhase: 'FINALIZATION'
    }
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => currentSnap,
      onFlowStateChanged: () => {},
      readJson: async (_c, path) => {
        if (path === '/lol-summoner/v1/current-summoner') return { summonerId: 777 } as never
        return {
          accountId: 888,
          timestamp: 100,
          itemSets: [{ uid: 'wegame-lockin', title: 'WeGame', priority: true, sortrank: 9999 }]
        } as never
      },
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method, body: req.body })
        return { ok: true, statusCode: 201 }
      }
    })

    // Initial hero selection writes once after 1100ms
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(1200)
    expect(writes).toHaveLength(1)

    // Entering GAME_STARTING re-asserts ordering once after 1500ms with HexBuddy higher sortrank than WeGame
    currentSnap = { ...currentSnap, timerPhase: 'GAME_STARTING' }
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(1600)
    expect(writes).toHaveLength(2)
    const body = writes[1].body as { itemSets: Array<{ uid: string; sortrank: number }> }
    const hex0 = body.itemSets.find((s) => s.uid === `${HEXBUDDY_ITEM_SET_UID_PREFIX}0`)!
    const wegame = body.itemSets.find((s) => s.uid === 'wegame-lockin')!
    expect(hex0.sortrank).toBeGreaterThan(wegame.sortrank)

    // Repeated GAME_STARTING ticks do NOT spam extra PUTs
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(2000)
    expect(writes).toHaveLength(2)

    controller.stop()
    vi.useRealTimers()
  })

  it('outranks high third-party sortranks (1e9/timestamp), re-asserts on external WeGame overwrites & GameStart, and ignores own already-ordered echoes', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string; body?: unknown }> = []
    const prefs = enabledExpPrefs({
      enableItemSets: true,
      autoSyncItemSetsOnHeroChange: true,
      focusItemSetByDefault: true
    })
    const expectedSets = buildHeroItemSetPayloads(seed, '54')
    let serverSets: unknown = {
      accountId: 888,
      timestamp: 100,
      itemSets: [
        {
          uid: 'wegame-high-rank',
          title: 'WeGame 推荐',
          type: 'custom',
          priority: true,
          sortrank: 1_798_220_000,
          associatedChampions: [54],
          associatedMaps: [12]
        }
      ]
    }
    let currentSnap: LcuChampSelectSnapshot | null = {
      inChampSelect: true,
      gameId: '2003',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '2003',
        ruleset: 'unverified',
        reason: 'test'
      },
      myHeroId: '54',
      allyHeroIds: ['54'],
      benchHeroIds: [],
      timerPhase: 'FINALIZATION'
    }
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => currentSnap,
      onFlowStateChanged: () => {},
      readJson: async (_c, path) => {
        if (path === '/lol-summoner/v1/current-summoner') {
          return { summonerId: 777, accountId: 888 } as never
        }
        return serverSets as never
      },
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method, body: req.body })
        serverSets = req.body
        return { ok: true, statusCode: 201 }
      }
    })

    // 1. Initial sync puts HexBuddy above WeGame with high int32 sortrank (2e9 band)
    controller.onPhase('ChampSelect', creds)
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(1200)
    expect(writes).toHaveLength(1)
    const firstBody = writes[0].body as { itemSets: Array<{ uid: string; sortrank: number }> }
    expect(firstBody.itemSets[0].uid).toBe(`${HEXBUDDY_ITEM_SET_UID_PREFIX}0`)
    expect(firstBody.itemSets[0].sortrank).toBe(PRIMARY_SORTRANK_BASE)
    expect(firstBody.itemSets[0].sortrank).toBeLessThanOrEqual(2_147_483_647)
    expect(isItemSetOrderSatisfied(serverSets, '54', expectedSets.length, true)).toBe(true)

    // 2. Own WS echo with already-satisfied order produces ZERO extra PUTs
    controller.onItemSetsChanged(serverSets, creds)
    await vi.advanceTimersByTimeAsync(1000)
    expect(writes).toHaveLength(1)

    // 3. External WeGame write steals top slot during ChampSelect -> controller detects and re-asserts once
    serverSets = {
      accountId: 888,
      timestamp: 200,
      itemSets: [
        {
          uid: 'wegame-late-write',
          title: 'WeGame 覆盖',
          type: 'custom',
          priority: true,
          sortrank: 1_000_000_000,
          associatedChampions: [54],
          associatedMaps: [12]
        },
        ...firstBody.itemSets
      ]
    }
    expect(isItemSetOrderSatisfied(serverSets, '54', expectedSets.length, true)).toBe(false)
    controller.onItemSetsChanged(serverSets, creds)
    await vi.advanceTimersByTimeAsync(700)
    expect(writes).toHaveLength(2)
    expect(isItemSetOrderSatisfied(serverSets, '54', expectedSets.length, true)).toBe(true)

    // 4. Transition to GameStart when already satisfied -> skips redundant PUT
    currentSnap = null
    controller.onChampSelectUpdate(null)
    controller.onPhase('GameStart', creds)
    await vi.advanceTimersByTimeAsync(500)
    expect(writes).toHaveLength(2)

    // 5. If WeGame writes at GameStart loading handoff -> GameStart window catches and re-asserts once
    serverSets = {
      accountId: 888,
      timestamp: 300,
      itemSets: [
        {
          uid: 'wegame-gamestart-write',
          title: 'WeGame 加载写入',
          type: 'custom',
          sortrank: 1_999_999_999,
          associatedChampions: [54],
          associatedMaps: [12]
        }
      ]
    }
    controller.onItemSetsChanged(serverSets, creds)
    await vi.advanceTimersByTimeAsync(700)
    expect(writes).toHaveLength(3)
    const finalBody = writes[2].body as { itemSets: Array<{ uid: string; sortrank: number }> }
    expect(finalBody.itemSets[0].uid).toBe(`${HEXBUDDY_ITEM_SET_UID_PREFIX}0`)
    expect(finalBody.itemSets.map((s) => s.uid)).toContain('wegame-gamestart-write')
    expect(finalBody.itemSets[0].sortrank).toBeGreaterThan(
      finalBody.itemSets.find((s) => s.uid === 'wegame-gamestart-write')!.sortrank
    )

    controller.stop()
    vi.useRealTimers()
  })
})

describe('Stage 2: L2 Flow & L3 Single-Target One-Shot Bench Snipe', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('supports delayed auto-accept with skip, and independent auto-skip-honor / cancellable auto-play-again', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string }> = []
    const prefs = enabledExpPrefs({
      enableAutoAccept: true,
      autoAcceptDelayMs: 3000,
      enableAutoSkipHonor: true,
      enableAutoPlayAgain: true,
      autoPlayAgainDelayMs: 4000
    })
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => null,
      onFlowStateChanged: () => {},
      readJson: async (_c, path) =>
        path.endsWith('ready-check')
          ? ({ state: 'InProgress', playerResponse: 'None' } as never)
          : null,
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method })
        return { ok: true, statusCode: 204 }
      }
    })

    controller.onPhase('ReadyCheck', creds)
    expect(controller.getFlowState().pendingAutoAcceptAt).not.toBeNull()
    await vi.advanceTimersByTimeAsync(3100)
    expect(writes).toEqual([{ path: '/lol-matchmaking/v1/ready-check/accept', method: 'POST' }])

    // Skip on next ReadyCheck
    controller.onPhase('Lobby', creds)
    controller.onPhase('ReadyCheck', creds)
    controller.skipPendingAutoAccept()
    await vi.advanceTimersByTimeAsync(5000)
    expect(writes).toHaveLength(1)

    // PreEndOfGame skips honor via modern /lol-honor/v1/ballot; EndOfGame play-again can be cancelled by user
    controller.onPhase('PreEndOfGame', creds)
    await vi.advanceTimersByTimeAsync(750)
    expect(writes.at(-1)?.path).toBe('/lol-honor/v1/ballot')

    controller.onPhase('EndOfGame', creds)
    expect(controller.getFlowState().pendingAutoPlayAgainAt).not.toBeNull()
    controller.cancelPendingAutoPlayAgain()
    await vi.advanceTimersByTimeAsync(5000)
    expect(writes.some((w) => w.path === '/lol-lobby/v2/play-again')).toBe(false)
    controller.stop()
  })

  it('falls back to honor-v2 OPT_OUT and dismiss-stats + play-again retry on HTTP 405', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string; body?: unknown }> = []
    let playAgainCalls = 0
    const prefs = enabledExpPrefs({
      enableAutoSkipHonor: true,
      enableAutoPlayAgain: true,
      autoPlayAgainDelayMs: 3000
    })
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => null,
      onFlowStateChanged: () => {},
      readJson: async (_c, path) => {
        if (path === '/lol-pre-end-of-game/v1/currentSequenceEvent') {
          return { name: 'missions-celebration' } as never
        }
        if (path === '/lol-honor-v2/v1/ballot') {
          return { gameId: 987654 } as never
        }
        return null
      },
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method, body: req.body })
        if (req.path === '/lol-honor/v1/ballot') {
          return { ok: false, statusCode: 405, errorCode: 'HTTP_405' }
        }
        if (req.path === '/lol-lobby/v2/play-again') {
          playAgainCalls++
          return playAgainCalls === 1
            ? { ok: false, statusCode: 405, errorCode: 'HTTP_405' }
            : { ok: true, statusCode: 204 }
        }
        return { ok: true, statusCode: 204 }
      }
    })

    controller.onPhase('PreEndOfGame', creds)
    await vi.advanceTimersByTimeAsync(800)
    expect(writes.map((w) => w.path)).toEqual([
      '/lol-pre-end-of-game/v1/complete/missions-celebration',
      '/lol-honor/v1/ballot',
      '/lol-honor-v2/v1/honor-player'
    ])
    expect(writes[2].body).toEqual({ gameId: 987654, honorCategory: 'OPT_OUT', summonerId: 0 })

    controller.onPhase('EndOfGame', creds)
    await vi.advanceTimersByTimeAsync(3100)
    expect(writes.slice(3).map((w) => w.path)).toEqual([
      '/lol-lobby/v2/play-again',
      '/lol-end-of-game/v1/state/dismiss-stats',
      '/lol-lobby/v2/play-again'
    ])
    controller.stop()
  })

  it('enforces opening-card guard, waiting-hero unlock snipe, timeout, and manual override', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string }> = []
    let currentSnap: LcuChampSelectSnapshot = {
      inChampSelect: true,
      gameId: '1001',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '1001',
        ruleset: 'unverified',
        reason: 'test'
      },
      myHeroId: null,
      allyHeroIds: [],
      benchHeroIds: ['10'],
      waitingBenchHeroIds: ['10'],
      teammateHeroIds: ['222'],
      timerPhase: 'BAN_PICK'
    }
    const prefs = enabledExpPrefs({
      enableBenchInstantSwap: true,
      benchInstantSwapAcknowledged: true,
      enableBenchAutoSnipe: true,
      benchAutoSnipeAcknowledged: true,
      benchAutoSnipeDelayMs: 500,
      benchAutoSnipeTimeoutSec: 10
    })

    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => currentSnap,
      onFlowStateChanged: () => {},
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method })
        return { ok: true, statusCode: 204 }
      }
    })

    // Opening card not picked yet -> refuses both swap and snipe
    expect((await controller.manualBenchSwap('10')).code).toBe('PICK_CARD_FIRST')
    expect(controller.startSingleTargetSnipe('10', 'waiting').code).toBe('PICK_CARD_FIRST')

    // After player picks hero 54, waiting hero 10 still cannot be manual-swapped during BAN_PICK
    currentSnap = { ...currentSnap, myHeroId: '54', allyHeroIds: ['54', '222'] }
    controller.onChampSelectUpdate(currentSnap)
    expect((await controller.manualBenchSwap('10')).code).toBe('WAITING_LOCKED')

    // Start single-target snipe on waiting hero 10 -> does not fire while still BAN_PICK
    expect(controller.startSingleTargetSnipe('10', 'waiting').ok).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(writes).toHaveLength(0)

    // Unlock enters FINALIZATION -> fires single swap after 500ms delay and terminates task as done
    currentSnap = { ...currentSnap, timerPhase: 'FINALIZATION', waitingBenchHeroIds: [] }
    controller.onChampSelectUpdate(currentSnap)
    await vi.advanceTimersByTimeAsync(550)
    expect(writes).toEqual([{ path: '/lol-champ-select/v1/session/bench/swap/10', method: 'POST' }])
    expect(controller.getFlowState().snipeTask.status).toBe('done')

    // Ally target snipe times out cleanly after N seconds
    currentSnap = { ...currentSnap, myHeroId: '10', benchHeroIds: ['54'], teammateHeroIds: ['222'] }
    controller.onChampSelectUpdate(currentSnap)
    expect(controller.startSingleTargetSnipe('222', 'ally').ok).toBe(true)
    await vi.advanceTimersByTimeAsync(10_100)
    expect(controller.getFlowState().snipeTask.status).toBe('timeout')

    // Manual swap overrides an active snipe task cleanly
    expect(controller.startSingleTargetSnipe('222', 'ally').ok).toBe(true)
    expect((await controller.manualBenchSwap('54')).ok).toBe(true)
    expect(controller.getFlowState().snipeTask.status).toBe('cancelled')
    controller.stop()
  })

  it('keeps auto-accept working across consecutive games, back-to-back ReadyChecks, and transient network errors', async () => {
    vi.useFakeTimers()
    const writes: Array<{ path: string; method: string }> = []
    let failNextAccept = false
    const prefs = enabledExpPrefs({
      enableAutoAccept: true,
      autoAcceptDelayMs: 2000
    })

    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => null,
      onFlowStateChanged: () => {},
      readJson: async <T>(_c: typeof creds, path: string): Promise<T | null> => {
        if (path === '/lol-matchmaking/v1/ready-check') {
          return { state: 'InProgress', playerResponse: 'None' } as T
        }
        return null
      },
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method })
        if (failNextAccept && req.path === '/lol-matchmaking/v1/ready-check/accept') {
          failNextAccept = false
          return { ok: false, statusCode: 0, errorCode: 'NETWORK_ERROR' }
        }
        return { ok: true, statusCode: 204 }
      }
    })

    // Match 1 ReadyCheck -> auto-accepts
    controller.onPhase('ReadyCheck', creds)
    await vi.advanceTimersByTimeAsync(2100)
    expect(writes).toHaveLength(1)

    // Someone declines and a new ReadyCheck pops WITHOUT leaving ReadyCheck phase -> still auto-accepts!
    controller.onReadyCheckUpdate({ state: 'InProgress', playerResponse: 'None', timer: 1 }, creds)
    await vi.advanceTimersByTimeAsync(2100)
    expect(writes).toHaveLength(2)

    // Match 1 completes -> Match 2 ReadyCheck hits a transient NETWORK_ERROR -> retries once and succeeds!
    controller.onPhase('ChampSelect', creds)
    controller.onPhase('InProgress', creds)
    controller.onPhase('EndOfGame', creds)
    controller.onPhase('Lobby', creds)
    controller.onPhase('Matchmaking', creds)
    failNextAccept = true
    controller.onPhase('ReadyCheck', creds)
    await vi.advanceTimersByTimeAsync(2100)
    expect(writes).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(1100)
    expect(writes).toHaveLength(4)

    // Match 3 ReadyCheck -> continues working cleanly
    controller.onPhase('ChampSelect', creds)
    controller.onPhase('InProgress', creds)
    controller.onPhase('Lobby', creds)
    controller.onPhase('ReadyCheck', creds)
    await vi.advanceTimersByTimeAsync(2100)
    expect(writes).toHaveLength(5)

    // Repeated EndOfGame polls must NOT reset an already-running EndOfGame auto-play-again timer
    prefs.enableAutoPlayAgain = true
    prefs.autoPlayAgainDelayMs = 3000
    controller.onPhase('InProgress', creds)
    controller.onPhase('WaitingForStats', creds)
    controller.onPhase('EndOfGame', creds)
    await vi.advanceTimersByTimeAsync(2000)
    controller.onPhase('EndOfGame', creds)
    await vi.advanceTimersByTimeAsync(1100)
    expect(writes.at(-1)).toEqual({ path: '/lol-lobby/v2/play-again', method: 'POST' })
    controller.stop()
  })

  it('retries atomic single-primary PUT on HTTP 413 without ever calling POST or looping on WebSocket echo (Issue #23)', async () => {
    vi.useFakeTimers()
    const zeriSets = buildHeroItemSetPayloads(seed, '221')
    expect(zeriSets.length).toBeGreaterThan(1)
    for (const set of zeriSets) {
      for (const block of set.blocks) {
        expect('recMath' in block).toBe(false)
        expect('minSummonerLevel' in block).toBe(false)
        expect('maxSummonerLevel' in block).toBe(false)
      }
    }

    const writes: Array<{ path: string; method: string; body?: unknown }> = []
    const preserved28 = Array.from({ length: 28 }, (_, i) => ({
      uid: `player-custom-${i}`,
      title: `自定义方案 ${i}`,
      type: 'custom',
      map: 'any',
      mode: 'any',
      priority: false,
      sortrank: i === 0 ? 1 : 0,
      startedFrom: 'blank',
      associatedMaps: [12],
      associatedChampions: [i + 1],
      preferredItemSlots: [],
      blocks: []
    }))
    let currentItemSets: Array<Record<string, unknown>> = [...preserved28]
    const prefs = enabledExpPrefs({
      enableItemSets: true,
      autoSyncItemSetsOnHeroChange: true,
      focusItemSetByDefault: true
    })
    const snap: LcuChampSelectSnapshot = {
      inChampSelect: true,
      gameId: '2023',
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '2023',
        ruleset: 'unverified',
        reason: 'test'
      },
      myHeroId: '221',
      allyHeroIds: ['221'],
      benchHeroIds: [],
      timerPhase: 'FINALIZATION'
    }
    const controller = new ExperimentalAutomationController({
      getPrefs: () => prefs,
      getBundle: () => seed,
      getCredentials: () => creds,
      getChampSelectSnapshot: () => snap,
      onFlowStateChanged: () => {},
      readJson: async (_c, path) => {
        if (path === '/lol-summoner/v1/current-summoner') {
          return { summonerId: 777, accountId: 888 } as never
        }
        return { accountId: 888, timestamp: 100, itemSets: currentItemSets } as never
      },
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method, body: req.body })
        const body = req.body as { itemSets?: Array<Record<string, unknown>> } | undefined
        const hexCount = (body?.itemSets ?? []).filter(
          (entry) =>
            typeof entry.uid === 'string' && entry.uid.startsWith(HEXBUDDY_ITEM_SET_UID_PREFIX)
        ).length
        if (req.method === 'PUT' && hexCount > 1) {
          return {
            ok: false,
            statusCode: 413,
            data: {
              errorCode: 'BAD_REQUEST_HEADERS',
              httpStatus: 413,
              message: 'Content length is too large'
            },
            errorCode: 'HTTP_413',
            errorMessage: '客户端拒绝操作（HTTP 413）'
          }
        }
        if (req.method === 'PUT' && body?.itemSets) {
          currentItemSets = [...body.itemSets]
          return { ok: true, statusCode: 204 }
        }
        return { ok: false, statusCode: 405, errorCode: 'UNEXPECTED_METHOD' }
      }
    })

    const res = await controller.syncCurrentHeroItemSets({ trigger: 'manual' })
    expect(res.ok).toBe(true)
    expect(writes).toHaveLength(2)
    expect(writes.every((w) => w.method === 'PUT')).toBe(true)
    expect(writes.some((w) => w.method === 'POST')).toBe(false)
    const compactEnvelope = writes[1].body as {
      itemSets: Array<{ uid: string; sortrank: number; associatedChampions: number[] }>
    }
    expect(compactEnvelope.itemSets).toHaveLength(29)
    expect(compactEnvelope.itemSets[0].uid).toBe('hexbuddy-aram-mayhem-0')
    expect(compactEnvelope.itemSets[0].associatedChampions).toEqual([221])
    expect(compactEnvelope.itemSets[0].sortrank).toBeGreaterThanOrEqual(2_000_000_000)

    // LCU WebSocket echo returns the atomic single-primary envelope; controller must NOT loop.
    controller.onItemSetsChanged(
      { accountId: 888, timestamp: 200, itemSets: currentItemSets },
      creds
    )
    await vi.advanceTimersByTimeAsync(2000)
    expect(writes).toHaveLength(2)

    controller.stop()
    vi.useRealTimers()
  })

  it('fails safely with actionable Chinese guidance without calling POST when single-primary PUT also hits HTTP 413', async () => {
    const writes: Array<{ path: string; method: string }> = []
    const preserved28 = Array.from({ length: 28 }, (_, i) => ({
      uid: `player-custom-${i}`,
      title: `自定义方案 ${i}`,
      sortrank: 0
    }))
    const res = await syncHeroItemSetsToClient({
      creds,
      prefs: enabledExpPrefs({ enableItemSets: true }),
      bundle: seed,
      heroId: '221',
      readJson: async (path) => {
        if (path === '/lol-summoner/v1/current-summoner') {
          return { summonerId: 777, accountId: 888 } as never
        }
        return { accountId: 888, timestamp: 100, itemSets: preserved28 } as never
      },
      transport: async (req) => {
        writes.push({ path: req.path, method: req.method })
        return {
          ok: false,
          statusCode: 413,
          data: { errorCode: 'BAD_REQUEST_HEADERS', httpStatus: 413 },
          errorCode: 'HTTP_413',
          errorMessage: '客户端拒绝操作（HTTP 413）'
        }
      }
    })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('HTTP_413')
    expect(res.message).toContain('28 套')
    expect(res.message).toContain('藏品 → 装备')
    expect(writes.every((w) => w.method === 'PUT')).toBe(true)
    expect(writes.some((w) => w.method === 'POST')).toBe(false)
  })

  it('retains Stage 1 and Stage 2 sanitized diagnostic log prefixes', () => {
    expect(isChampSelectDiagnosticLine('2026-12-23T00:00:00Z [LCU-CATALOG] healed heroes=1')).toBe(
      true
    )
    expect(isChampSelectDiagnosticLine('2026-12-23T00:00:00Z [EXP-SNIPE] end status=done')).toBe(
      true
    )
    expect(isChampSelectDiagnosticLine('2026-12-23T00:00:00Z [EXP-ITEMS] sync sets=2')).toBe(true)
  })
})
