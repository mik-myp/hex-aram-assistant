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
  mergeHeroItemSets,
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
        { uid: 'wegame-recommended-1', title: 'WeGame 推荐出装', sortrank: 0 },
        { uid: `${HEXBUDDY_ITEM_SET_UID_PREFIX}0`, title: '旧 HexBuddy 方案', sortrank: 1 },
        { uid: 'player-custom-1', title: '我的自定义方案', sortrank: 2 }
      ]
    }

    const focused = mergeHeroItemSets(existing, heroSets, true)
    expect(focused.removedCount).toBe(1)
    expect(focused.envelope.itemSets[0].uid).toBe(`${HEXBUDDY_ITEM_SET_UID_PREFIX}0`)
    expect(focused.envelope.itemSets.map((s) => s.uid)).toContain('wegame-recommended-1')
    expect(focused.envelope.itemSets.map((s) => s.uid)).toContain('player-custom-1')

    const nonFocused = mergeHeroItemSets(existing, heroSets, false)
    expect(nonFocused.envelope.itemSets[0].uid).toBe('wegame-recommended-1')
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

    // PreEndOfGame skips honor; EndOfGame play-again can be cancelled by user
    controller.onPhase('PreEndOfGame', creds)
    await vi.advanceTimersByTimeAsync(700)
    expect(writes.at(-1)?.path).toBe('/lol-honor-v2/v1/ballot')

    controller.onPhase('EndOfGame', creds)
    expect(controller.getFlowState().pendingAutoPlayAgainAt).not.toBeNull()
    controller.cancelPendingAutoPlayAgain()
    await vi.advanceTimersByTimeAsync(5000)
    expect(writes.some((w) => w.path === '/lol-lobby/v2/play-again')).toBe(false)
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
