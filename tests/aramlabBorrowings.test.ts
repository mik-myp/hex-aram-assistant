import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES, sanitizeUserPreferences } from '../src/shared/configSchema'
import { resolveStableLiveHeroId } from '../src/main/game/visionLoop'
import { CnStatsCollector } from '../src/main/data/cnStatsCollector'
import { evaluateSituationalAugments } from '../src/main/ai/augmentScoring'
import { planDynamicItems } from '../src/main/ai/dynamicItemPlanner'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { isDestinyWeaponPicked } from '../src/main/ai/fountainRationale'
import { scoreDynamicItemPool } from '../src/main/ai/dynamicItemScorer'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { rawCnMatch } from './helpers/cnStatsFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'
import type { GameLiveState, SeedBundle } from '../src/shared/types'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function baseLiveState(overrides: Partial<GameLiveState> = {}): GameLiveState {
  return {
    connectionMode: 'live-in-game',
    myHeroId: '157',
    allyHeroIds: ['157', '1', '2', '3', '4'],
    benchHeroIds: [],
    enemyHeroIds: ['11', '22', '33', '44', '55'],
    enemyPlayers: [],
    allyPlayers: [],
    currentLevel: 7,
    currentGold: 3200,
    isDead: true,
    isAugmentMilestone: false,
    currentItemIds: [],
    pickedAugmentIds: [],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: Date.now(),
    ...overrides
  }
}

describe('Viego/Neeko mid-match hero lock & config schema extensions', () => {
  it('locks Viego (234) and Neeko (518) against mid-match possession/disguise flicker while resetting on new match', () => {
    expect(resolveStableLiveHeroId('234', '157', false)).toBe('234')
    expect(resolveStableLiveHeroId('518', '103', false)).toBe('518')
    expect(resolveStableLiveHeroId('234', '157', true)).toBe('157')
    expect(resolveStableLiveHeroId('157', '157', false)).toBe('157')
    expect(resolveStableLiveHeroId('157', null, false)).toBe('157')
  })

  it('sanitizes minimal hudDensity and hideHudFromCapture cleanly', () => {
    expect(DEFAULT_USER_PREFERENCES.hideHudFromCapture).toBe(false)
    const prefs = sanitizeUserPreferences({
      hudDensity: 'minimal',
      hideHudFromCapture: true
    })
    expect(prefs.hudDensity).toBe('minimal')
    expect(prefs.hideHudFromCapture).toBe(true)

    const fallback = sanitizeUserPreferences({
      hudDensity: 'invalid-mode',
      hideHudFromCapture: 'yes'
    })
    expect(fallback.hudDensity).toBe('compact')
    expect(fallback.hideHudFromCapture).toBe(false)
  })
})

describe('CnStatsCollector persistent outbox retry', () => {
  it('persists sanitized matches on transient 503 failure and drains on next boot without LCU credentials', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cn-outbox-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const statePath = join(dir, 'cn-stats-state.json')
    const prefs = {
      ...DEFAULT_USER_PREFERENCES,
      enableCnStatsContribution: true,
      cnStatsEndpoint: 'https://stats.example.com'
    }
    const read = vi.fn(async (_credentials: unknown, urlPath: string): Promise<unknown> =>
      urlPath.includes('current-summoner')
        ? { games: { games: [{ gameId: 777, queueId: 2400 }] } }
        : rawCnMatch()
    )
    const failingFetch = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/health')
        ? Response.json({ ok: true, ingestFeatures: [] })
        : new Response('upstream busy', { status: 503 })
    )
    const first = new CnStatsCollector({
      statePath,
      preferences: () => prefs,
      read,
      fetch: failingFetch,
      log: vi.fn()
    })
    await first.init()
    first.onPhase('Lobby', { port: '12345', token: 'PRIVATE-TOKEN' })
    await first.flush()
    first.stop()

    const persisted = await readFile(statePath, 'utf8')
    expect(persisted).toContain('pendingOutbox')
    expect(persisted).not.toMatch(/PRIVATE-TOKEN|puuid|decisionPath/)
    expect(first.state.value.pendingOutbox).toHaveLength(1)

    // Restart collector without LCU credentials: outbox should drain automatically on None phase.
    const recoveringFetch = vi.fn<typeof fetch>(async () =>
      Response.json({ ok: true, deduplicated: false })
    )
    const second = new CnStatsCollector({
      statePath,
      preferences: () => prefs,
      read: vi.fn(),
      fetch: recoveringFetch,
      log: vi.fn()
    })
    await second.init()
    second.onPhase(null, null)
    await second.flush()
    second.stop()

    expect(recoveringFetch).toHaveBeenCalledTimes(1)
    expect(second.state.value.totalContributedMatches).toBe(1)
    expect(second.state.value.pendingOutbox).toBeUndefined()
  })
})

describe('Combo delta vs picked augment, Destiny Weapon, and unpicked augment deconfounding', () => {
  it('computes comboDeltaFromPicked relative to the picked partner augment baseline', () => {
    const base = readSeedBundle()
    const heroId = Object.keys(base.heroes)[0]!
    const heroAugs = base.heroAugments[heroId] ?? []
    const pickedId = heroAugs[0]![0]
    const candA = heroAugs[1]![0]
    const candB = heroAugs[2]![0]
    const bundle: SeedBundle = {
      ...base,
      heroAugmentCombos: {
        ...base.heroAugmentCombos,
        [heroId]: [
          {
            augmentIds: [pickedId, candA],
            games: 500,
            wins: 360
          }
        ]
      }
    }
    const state = baseLiveState({
      myHeroId: heroId,
      pickedAugmentIds: [pickedId],
      candidateAugmentIds: [candA, candB]
    })
    const ctx = analyzeMatchContext(bundle, state, heroId)
    const evals = evaluateSituationalAugments(
      bundle,
      state,
      heroId,
      ctx.threatRadar,
      [candA, candB],
      null,
      ctx
    )
    const matched = evals.find((row) => row.augmentId === candA)
    expect(matched?.comboPartnerId).toBe(pickedId)
    expect(matched?.comboPartnerName).toBe(bundle.augments[pickedId]?.name)
    expect(typeof matched?.comboDeltaFromPicked).toBe('number')
    expect(matched!.comboDeltaFromPicked!).toBeGreaterThan(0.05)
    expect(matched?.comboObservedGames).toBe(500)
  })

  it('surfaces Destiny Weapon first-legendary rationale when no legendary is owned yet', () => {
    const base = readSeedBundle()
    const destinyId = Object.keys(base.augments).find((id) =>
      /^命[运定]之武器$/.test(base.augments[id]?.name ?? '')
    )
    const heroId = base.heroes['157'] ? '157' : Object.keys(base.heroes)[0]!
    const effectiveDestinyId = destinyId ?? '999901'
    const bundle: SeedBundle = destinyId
      ? base
      : {
          ...base,
          augments: {
            ...base.augments,
            [effectiveDestinyId]: {
              id: effectiveDestinyId,
              name: '命运之武器',
              rarity: 'gold',
              desc: '你的第一件传说装备会随参与击杀成长。',
              iconUrl: '',
              tags: [],
              pinyinFull: 'mingyunzhiwuqi',
              pinyinInitials: 'myzwq'
            }
          }
        }
    expect(isDestinyWeaponPicked(bundle, [effectiveDestinyId])).toBe(true)
    const state = baseLiveState({
      myHeroId: heroId,
      pickedAugmentIds: [effectiveDestinyId],
      currentItemIds: []
    })
    const guide = buildHeroDetailGuide(bundle, heroId)
    const ctx = analyzeMatchContext(bundle, state, heroId)
    const planned = planDynamicItems(bundle, state, guide, ctx)
    expect(planned.fountainRationale?.kind).toBe('augment')
    expect(planned.fountainRationale?.text).toContain('命运之武器首件')
  })

  it('penalizes off-core items dominated by unpicked augments while preserving them when picked', () => {
    const base = readSeedBundle()
    const heroId = base.heroes['1'] ? '1' : Object.keys(base.heroes)[0]!
    const probeState = baseLiveState({ myHeroId: heroId, pickedAugmentIds: [] })
    const probeCtx = analyzeMatchContext(base, probeState, heroId)
    const targetItemId = '3157' // Zhonya's Hourglass (standard AP item, non-lateMultiplier)
    const augId = Object.keys(base.augments)[0]!
    const existingRows = (base.heroItems[heroId] ?? []).filter((row) => row[0] !== targetItemId)
    const bundle: SeedBundle = {
      ...base,
      heroItems: {
        ...base.heroItems,
        [heroId]: [...existingRows, [targetItemId, 40000, 22400]]
      },
      heroAugmentItems: {
        ...base.heroAugmentItems,
        [heroId]: {
          ...base.heroAugmentItems[heroId],
          [augId]: [[targetItemId, probeCtx.effectiveStyle, 32000, 19200]]
        }
      }
    }
    const withoutAugState = baseLiveState({
      myHeroId: heroId,
      currentItemIds: ['3118', '3116'],
      pickedAugmentIds: []
    })
    const withAugState = baseLiveState({
      myHeroId: heroId,
      currentItemIds: ['3118', '3116'],
      pickedAugmentIds: [augId]
    })
    const ctxWithout = analyzeMatchContext(bundle, withoutAugState, heroId)
    const ctxWith = analyzeMatchContext(bundle, withAugState, heroId)

    const scoreWithout = scoreDynamicItemPool({
      bundle,
      state: withoutAugState,
      context: ctxWithout,
      style: ctxWithout.effectiveStyle,
      candidateIds: [targetItemId]
    })[0]
    const scoreWith = scoreDynamicItemPool({
      bundle,
      state: withAugState,
      context: ctxWith,
      style: ctxWith.effectiveStyle,
      candidateIds: [targetItemId]
    })[0]

    expect(scoreWithout).toBeDefined()
    expect(scoreWith).toBeDefined()
    expect(scoreWithout!.weights.hero).toBeLessThan(scoreWith!.weights.hero)
  })
})
