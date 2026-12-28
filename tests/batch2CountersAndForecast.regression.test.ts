import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CounterObservation } from '../src/main/game/counterObservation'
import type { LiveMatchSnapshot } from '../src/main/game/liveWatcher'
import { counterTiming } from '../src/main/ai/counterTiming'
import { analyzeMatchContext } from '../src/main/ai/matchContext'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { attachDecisionPaths } from '../src/main/data/decisionTimeline'
import { sanitizeLcuMatchDetail } from '../src/main/data/cnStatsSanitizer'
import { CnStatsState } from '../src/main/data/cnStatsState'
import { CnStatsCollector } from '../src/main/data/cnStatsCollector'
import { DEFAULT_USER_PREFERENCES } from '@shared/configSchema'
import { makeGameState, readSeedBundle, verifiedMayhemMode } from './helpers/regressionFixtures'
import { rawCnMatch } from './helpers/cnStatsFixtures'

const bundle = readSeedBundle()
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function liveSnap(overrides: Partial<LiveMatchSnapshot> = {}): LiveMatchSnapshot {
  return {
    inGame: true,
    playerCount: 10,
    modeSupport: { ...verifiedMayhemMode(), gameId: 'game-1' },
    myHeroId: '22',
    allyHeroIds: ['22', '1', '54', '81', '145'],
    enemyHeroIds: ['238', '51', '8', '16', '36'],
    enemyPlayers: [
      { heroId: '238', kills: 4, deaths: 1, assists: 1, itemIds: ['3142'], isFedBoss: false },
      { heroId: '51', kills: 2, deaths: 2, assists: 2, itemIds: ['3031'], isFedBoss: false }
    ],
    allyPlayers: [],
    currentLevel: 9,
    currentGold: 1400,
    isDead: false,
    isAugmentMilestone: false,
    currentItemIds: ['3031'],
    gameTimeSec: 100,
    ...overrides
  }
}

describe('Batch 2 Pillar A: CounterObservation & damage-typed counterTiming', () => {
  it('does not falsely latch a bare namesake repeat kill when the kill event precedes isDead (P1-04)', () => {
    const obs = new CounterObservation()
    // First death cleanly confirmed to Zed (238) via tagged riotId
    obs.sample(
      liveSnap({
        isDead: true,
        gameTimeSec: 100,
        lastKillerHeroId: '238',
        lastDeathEvent: { at: 100, id: 10, bareKiller: false }
      })
    )
    // Respawned
    obs.sample(liveSnap({ isDead: false, gameTimeSec: 120 }))
    // New kill event arrives while player is still alive on tick 150 with bare namesake
    obs.sample(
      liveSnap({
        isDead: false,
        gameTimeSec: 150,
        lastKillerHeroId: '238',
        lastDeathEvent: { at: 150, id: 20, bareKiller: true, shortenedKiller: true }
      })
    )
    // First dead frame (151s) with bare namesake must NOT confirm repeat kill yet
    const firstDead = obs.sample(
      liveSnap({
        isDead: true,
        gameTimeSec: 151,
        lastKillerHeroId: '238',
        lastDeathEvent: { at: 150, id: 20, bareKiller: true, shortenedKiller: true }
      })
    )
    expect(firstDead.repeatedKiller).toBe(false)
    expect(firstDead.lastKillerHeroId).toBeNull()
  })

  it('keeps physical and magic protection separate and resolves Ornn Masterwork IDs', () => {
    const stateWithBanshee = makeGameState({
      myHeroId: '99',
      currentItemIds: ['6655', '3102'], // Luden's + Banshee's Veil (MR only)
      isDead: true,
      lastKillerHeroId: '238',
      repeatedKiller: true,
      enemyHeroIds: ['238', '51', '8', '16', '36'],
      enemyPlayers: [
        {
          heroId: '238',
          kills: 9,
          deaths: 1,
          assists: 2,
          itemIds: ['3142', '6692'],
          isFedBoss: true
        }
      ]
    })
    const ctx1 = analyzeMatchContext(bundle, stateWithBanshee, '99')
    const timing1 = counterTiming(bundle, stateWithBanshee, ctx1)
    expect(timing1.protectedFor('mr')).toBe(true)
    expect(timing1.protectedFor('armor')).toBe(false)
    expect(timing1.defenseFor('armor')).toBe(true)

    // Ornn Masterwork Death's Dance (7048 -> base 6333) protects vs physical, not magic
    const stateWithOrnnDD = makeGameState({
      myHeroId: '22',
      currentItemIds: ['3031', '7048'],
      isDead: true
    })
    const ctx2 = analyzeMatchContext(bundle, stateWithOrnnDD, '22')
    const timing2 = counterTiming(bundle, stateWithOrnnDD, ctx2)
    expect(timing2.protectedFor('armor')).toBe(true)
    expect(timing2.protectedFor('mr')).toBe(false)
  })
})

describe('Batch 2 Pillar B: Pick trust, purchase forecast & crit panel lag', () => {
  it('holds cross-style synthesis on unverified ADAPt click even after buying Cloth Armor (P0-05)', () => {
    const adaptId = Object.values(bundle.augments).find((a) => a.name === '物理转魔法')!.id
    const baseState = makeGameState({
      myHeroId: '22',
      currentLevel: 11,
      isDead: true,
      currentGold: 3800,
      currentItemIds: ['3031', '3085', '1029'], // IE + Runaan's + unrelated Cloth Armor
      pickedAugmentIds: [adaptId],
      pickedAugments: [
        {
          augmentId: adaptId,
          milestone: 7,
          source: 'auto-inferred',
          confidence: 0.86,
          evidence: 'click',
          pickedAt: 1000,
          itemsAtPick: ['3031', '3085'],
          candidateIds: [adaptId]
        }
      ]
    })
    const advice = computeLocalTacticalAdvice(bundle, baseState, '22', { forHud: true })
    expect(advice.pendingPurchase?.augmentId).toBe(adaptId)
    expect(advice.purchaseNote?.holdSynthesis).toBe(true)
    expect(advice.fountainShopping?.canCompleteNow).toBe(false)
  })

  it('discounts redundant crit items when verified Critical Strikes reaches 100% despite lagging 50% live panel (P0-06)', () => {
    const critAugId = Object.values(bundle.augments).find((a) => a.name === '关键暴击')!.id
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentLevel: 11,
      isDead: true,
      currentGold: 1400,
      currentItemIds: ['3031', '3085'], // 25% + 25% = 50% equipped crit
      pickedAugmentIds: [critAugId],
      pickedAugments: [
        {
          augmentId: critAugId,
          milestone: 7,
          source: 'scoreboard',
          confidence: 1,
          evidence: 'scoreboard',
          pickedAt: 1000
        }
      ],
      liveStats: {
        observedAt: 1000,
        stats: { critChance: 0.5, attackRange: 600 }, // Lagging panel still shows 50%
        summonerSpells: [],
        lastCombatEventAt: null,
        gameTime: 500
      }
    })
    const advice = computeLocalTacticalAdvice(bundle, state, '22', { forHud: true })
    const nextId = advice.immediateNextItem?.itemId
    expect(nextId).toBeDefined()
    // Should not recommend another pure crit item like Yun Tal (3032) when already at 100% crit
    expect(nextId).not.toBe('3032')
  })
})

describe('Batch 2 Pillar C: decisionTimeline, CnStatsState EBUSY guard & gameId mismatch guard', () => {
  it('does not veto decisionPath when selling a Guardian starter item or undoing a component, but vetoes core undo', () => {
    const baseRaw = rawCnMatch()
    const raw = {
      ...baseRaw,
      participants: baseRaw.participants.map((p, idx) => ({ ...p, participantId: idx + 1 }))
    }
    const match = sanitizeLcuMatchDetail(raw)!
    const p0 = match.participants[0]
    const shopItems = p0.items.filter(
      (id) =>
        bundle.items[id]?.category === 'complete_equipment' &&
        !bundle.items[id].types.includes('Boots') &&
        bundle.itemConstraints?.[id]?.purchasable === true &&
        bundle.itemConstraints?.[id]?.acquisition === 'shop'
    )
    expect(shopItems.length).toBeGreaterThanOrEqual(2)
    const timeline = {
      frames: [
        {
          events: [
            {
              type: 'ITEM_PURCHASED',
              participantId: 1,
              itemId: Number(shopItems[0]),
              timestamp: 120_000
            },
            // Selling Guardian's Orb (3112) & undoing Amp Tome (1052) must NOT veto core order
            { type: 'ITEM_SOLD', participantId: 1, itemId: 3112, timestamp: 200_000 },
            { type: 'ITEM_UNDO', participantId: 1, beforeId: 1052, afterId: 0, timestamp: 210_000 },
            ...shopItems.slice(1).map((id, idx) => ({
              type: 'ITEM_PURCHASED',
              participantId: 1,
              itemId: Number(id),
              timestamp: 300_000 + idx * 60_000
            }))
          ]
        }
      ]
    }
    const res = attachDecisionPaths(timeline, raw, match, bundle)
    expect(res.fromEvents).toBeGreaterThanOrEqual(1)
    expect(p0.decisionPath?.items).toEqual(shopItems)

    // Undoing a completed shop core MUST veto the player's decisionPath
    const match2 = sanitizeLcuMatchDetail(raw)!
    const coreUndoTimeline = {
      frames: [
        {
          events: [
            ...timeline.frames[0].events,
            {
              type: 'ITEM_UNDO',
              participantId: 1,
              beforeId: Number(shopItems[0]),
              afterId: 0,
              timestamp: 350_000
            }
          ]
        }
      ]
    }
    attachDecisionPaths(coreUndoTimeline, raw, match2, bundle)
    expect(match2.participants[0].decisionPath).toBeUndefined()
  })

  it('refuses to overwrite local contribution history after a transient read failure (P1-09)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-cn-state-'))
    tempDirs.push(dir)
    const filePath = join(dir, 'state.json')
    const initial = {
      installId: '11111111-1111-4111-8111-111111111111',
      uploadedHashes: ['a'.repeat(64)],
      lastPreviewMatch: null,
      totalContributedMatches: 7
    }
    writeFileSync(filePath, JSON.stringify(initial), 'utf-8')

    // Simulate directory-instead-of-file EISDIR/EACCES transient read error on a separate path
    const blockedState = new CnStatsState(dir)
    await blockedState.load()
    expect(blockedState.isReadBlocked).toBe(true)
    await blockedState.save() // Must be a safe no-op, not throw or wipe
    expect(JSON.parse(readFileSync(filePath, 'utf-8')).totalContributedMatches).toBe(7)
  })

  it('refuses to attach skillOrder or decisionPath when LCU returns a different gameId (P1-10)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-cn-mismatch-'))
    tempDirs.push(dir)
    const detail = rawCnMatch()
    detail.gameId = 124
    const timeline = {
      frames: [
        {
          events: [
            { type: 'SKILL_LEVEL_UP', participantId: 1, skillSlot: 1, timestamp: 1000 },
            { type: 'SKILL_LEVEL_UP', participantId: 1, skillSlot: 2, timestamp: 2000 },
            { type: 'SKILL_LEVEL_UP', participantId: 1, skillSlot: 3, timestamp: 3000 },
            { type: 'SKILL_LEVEL_UP', participantId: 1, skillSlot: 1, timestamp: 4000 }
          ]
        }
      ]
    }
    const uploads: Array<{ participants: Array<Record<string, unknown>> }> = []
    const collector = new CnStatsCollector({
      getBundle: () => bundle,
      statePath: join(dir, 'state.json'),
      preferences: () => ({
        ...DEFAULT_USER_PREFERENCES,
        enableCnStatsContribution: true,
        cnStatsEndpoint: 'https://stats.example.com'
      }),
      read: async (_creds, path) => {
        if (path.includes('current-summoner'))
          return { games: { games: [{ gameId: 123, queueId: 2400 }] } }
        if (path.includes('game-timelines')) return timeline
        return detail
      },
      fetch: async (url, init) => {
        if (String(url).endsWith('/api/v1/health'))
          return Response.json({ ok: true, ingestFeatures: ['skillOrder', 'decisionPath'] })
        uploads.push(JSON.parse(String(init?.body)))
        return Response.json({ ok: true, deduplicated: false })
      },
      log: () => {}
    })
    try {
      await collector.init()
      collector.onPhase('Lobby', { port: '12345', token: 'tok' })
      await collector.flush()
      expect(uploads).toHaveLength(1)
      expect(uploads[0].participants[0]).not.toHaveProperty('skillOrder')
      expect(uploads[0].participants[0]).not.toHaveProperty('decisionPath')
    } finally {
      collector.stop()
      await collector.flush()
    }
  })
})
