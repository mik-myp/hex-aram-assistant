import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import {
  compareLocalAugmentsWithTruth,
  extractLcuPlayerAugments,
  findSelfParticipantInMatchDetail,
  PostMatchAugmentAuditor,
  type AugmentAuditComparison,
  type LocalMatchAugmentSnapshot
} from '../src/main/telemetry/postMatchAugmentAudit'
import { UsageTelemetryService } from '../src/main/telemetry/usageTelemetry'
import { makeGameState } from './helpers/regressionFixtures'
import type { LcuCredentials } from '../src/main/game/lcuCredentials'

const CREDS: LcuCredentials = { port: '12345', token: 'secret' }

const tempDirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeSnapshot(patch: Partial<LocalMatchAugmentSnapshot> = {}): LocalMatchAugmentSnapshot {
  return {
    gameId: '987654321',
    heroId: '22',
    allyHeroIds: ['22', '99', '12', '81', '16'],
    pickedAugmentIds: ['1048', '1205', '3134', '2157'],
    pickedAugmentSources: {
      '1048': 'auto-inferred',
      '1205': 'api-verified',
      '3134': 'auto-inferred',
      '2157': 'scoreboard'
    },
    maxLevel: 16,
    gameTimeSec: 900,
    endedAt: 1_796_200_900_000,
    ...patch
  }
}

describe('Tier 1 #4 post-match LCU playerAugment1..6 silent audit', () => {
  it('extracts deduplicated positive playerAugment1..6 IDs and ignores zeros/invalid values', () => {
    expect(
      extractLcuPlayerAugments({
        stats: {
          playerAugment1: 1048,
          playerAugment2: 0,
          playerAugment3: 1205,
          playerAugment4: 1048,
          playerAugment5: -1,
          playerAugment6: 3134
        }
      })
    ).toEqual(['1048', '1205', '3134'])
    expect(extractLcuPlayerAugments(null)).toEqual([])
  })

  it('locates self participant without reading PII, including mirror-match disambiguation by teamId or ally overlap', () => {
    const mirrorDetail = {
      gameId: 987654321,
      participants: [
        { championId: 22, teamId: 100, stats: { playerAugment1: 1048 } },
        { championId: 99, teamId: 100, stats: {} },
        { championId: 12, teamId: 100, stats: {} },
        { championId: 81, teamId: 100, stats: {} },
        { championId: 16, teamId: 100, stats: {} },
        { championId: 22, teamId: 200, stats: { playerAugment1: 9999 } },
        { championId: 1, teamId: 200, stats: {} },
        { championId: 2, teamId: 200, stats: {} },
        { championId: 3, teamId: 200, stats: {} },
        { championId: 4, teamId: 200, stats: {} }
      ]
    }
    const snap = makeSnapshot({ allyHeroIds: ['22', '99', '12', '81', '16'] })
    const byAllyOverlap = findSelfParticipantInMatchDetail(mirrorDetail, snap)
    expect(byAllyOverlap?.teamId).toBe(100)

    const byTeamHint = findSelfParticipantInMatchDetail(
      mirrorDetail,
      makeSnapshot({ allyHeroIds: [] }),
      200
    )
    expect(byTeamHint?.teamId).toBe(200)

    // Ambiguous mirror match with no team hint and no ally overlap fails closed.
    expect(
      findSelfParticipantInMatchDetail(mirrorDetail, makeSnapshot({ allyHeroIds: [] }))
    ).toBeNull()
  })

  it('computes exact match, recall/missing, false positives, and auto-inferred breakdown accurately', () => {
    const exact = compareLocalAugmentsWithTruth(makeSnapshot(), ['1048', '1205', '3134', '2157'])
    expect(exact).toEqual({
      exactMatch: true,
      truthTotal: 4,
      correct: 4,
      missing: 0,
      falsePositive: 0,
      autoInferredCorrect: 2,
      autoInferredWrong: 0
    })

    const mixed = compareLocalAugmentsWithTruth(
      makeSnapshot({
        pickedAugmentIds: ['1048', '1205', '7777'],
        pickedAugmentSources: {
          '1048': 'auto-inferred',
          '1205': 'scoreboard',
          '7777': 'auto-inferred'
        }
      }),
      ['1048', '1205', '3134', '2157']
    )
    expect(mixed).toEqual({
      exactMatch: false,
      truthTotal: 4,
      correct: 2,
      missing: 2,
      falsePositive: 1,
      autoInferredCorrect: 1,
      autoInferredWrong: 1
    })

    expect(compareLocalAugmentsWithTruth(makeSnapshot(), [])).toBeNull()
  })

  it('audits silently post-match, never reads during gameplay, deduplicates gameId, and guards against mismatched detail gameId', async () => {
    const results: AugmentAuditComparison[] = []
    let blocked = true
    let detailCalls = 0
    const read = vi.fn(async (_creds: LcuCredentials, path: string) => {
      if (path.includes('/current-summoner/matches')) {
        return {
          games: {
            games: [
              {
                gameId: 555001,
                queueId: 2400,
                gameCreation: 1_796_200_000_000,
                gameDuration: 900,
                participants: [{ championId: 22, teamId: 100, stats: {} }]
              }
            ]
          }
        }
      }
      if (path.includes('/games/555001')) {
        detailCalls++
        // First call returns wrong gameId (should not audit), second returns correct gameId.
        if (detailCalls === 1) {
          return {
            gameId: 555002,
            participants: [{ championId: 22, teamId: 100, stats: { playerAugment1: 9999 } }]
          }
        }
        return {
          gameId: 555001,
          participants: [
            {
              championId: 22,
              teamId: 100,
              stats: {
                playerAugment1: 1048,
                playerAugment2: 1205,
                playerAugment3: 3134,
                playerAugment4: 2157,
                playerAugment5: 0,
                playerAugment6: 0
              }
            }
          ]
        }
      }
      return null
    })

    const auditor = new PostMatchAugmentAuditor({
      read,
      networkBlocked: () => blocked,
      recordResult: (r) => results.push(r),
      now: () => 1_796_200_900_000,
      initialDelayMs: 10,
      retryDelayMs: 10
    })

    const liveState = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      allyHeroIds: ['22', '99', '12', '81', '16'],
      currentLevel: 16,
      pickedAugmentIds: ['1048', '1205', '3134', '7777'],
      pickedAugments: [
        {
          augmentId: '1048',
          milestone: 1,
          source: 'auto-inferred',
          confidence: 0.86,
          evidence: 'click',
          pickedAt: 1000
        },
        {
          augmentId: '1205',
          milestone: 7,
          source: 'scoreboard',
          confidence: 1,
          evidence: 'tab',
          pickedAt: 2000
        },
        {
          augmentId: '3134',
          milestone: 11,
          source: 'api-verified',
          confidence: 0.9,
          evidence: 'stat',
          pickedAt: 3000
        },
        {
          augmentId: '7777',
          milestone: 15,
          source: 'auto-inferred',
          confidence: 0.86,
          evidence: 'click',
          pickedAt: 4000
        }
      ],
      modeSupport: {
        status: 'supported',
        queueId: 2400,
        gameId: '555001',
        ruleset: 'unverified',
        reason: 'ok'
      },
      liveStats: {
        observedAt: 1000,
        gameTime: 900,
        stats: {},
        summonerSpells: [],
        lastCombatEventAt: null
      }
    })

    auditor.observeLiveState(liveState, '555001')
    auditor.onPhase('InProgress', CREDS)
    await auditor.flush()
    expect(read).not.toHaveBeenCalled()

    // Match ends -> EndOfGame -> first flush sees mismatched gameId, second flush succeeds.
    blocked = false
    auditor.onLiveMatchEnded()
    auditor.onPhase('EndOfGame', CREDS)
    await auditor.flush()
    expect(results).toHaveLength(0)

    await auditor.flush()
    expect(results).toEqual([
      {
        exactMatch: false,
        truthTotal: 4,
        correct: 3,
        missing: 1,
        falsePositive: 1,
        autoInferredCorrect: 1,
        autoInferredWrong: 1
      }
    ])

    // Subsequent Lobby/None transitions never double-audit the same match.
    auditor.onPhase('Lobby', CREDS)
    await auditor.flush()
    expect(results).toHaveLength(1)
    auditor.stop()
  })

  it('records 8 audit telemetry counters and gracefully strips audit keys on HTTP 400 from older servers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-audit-telemetry-'))
    tempDirs.push(dir)
    const sentPayloads: Array<Record<string, unknown>> = []
    let attempt = 0
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      attempt++
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      sentPayloads.push(parsed)
      if (attempt === 1) {
        return new Response('unknown key', { status: 400 })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }) as unknown as typeof fetch

    const service = new UsageTelemetryService({
      statePath: join(dir, 'usage-telemetry.json'),
      version: () => '1.1.10',
      preferences: () => ({
        ...DEFAULT_USER_PREFERENCES,
        cnStatsEndpoint: 'https://stats.example.test'
      }),
      displayInfo: () => ({ width: 1920, height: 1080, refreshHz: 144 }),
      ocrStats: () => ({
        iconFastHit: 0,
        iconFusionHit: 0,
        winrtAttempts: 0,
        winrtHits: 0,
        winrtEmpty: 0,
        winrtErrors: 0,
        tesseractTriggers: 0,
        tesseractHits: 0,
        tesseractEmpty: 0,
        tesseractFailures: 0,
        tesseractTimeouts: 0,
        tesseractLangSource: 'unused' as const
      }),
      networkBlocked: () => false,
      development: false,
      fetch: mockFetch,
      now: () => Date.UTC(2026, 11, 29, 2, 0, 0)
    })

    service.recordHud('drawerOpenCount', 1)
    service.recordAugment('pickRank1Count', 2)
    service.recordAugmentAudit({
      exactMatch: false,
      truthTotal: 4,
      correct: 3,
      missing: 1,
      falsePositive: 1,
      autoInferredCorrect: 2,
      autoInferredWrong: 1
    })

    const ok = await service.flush()
    expect(ok).toBe(true)
    expect(sentPayloads).toHaveLength(2)
    // First payload includes all 8 audit counters
    expect(sentPayloads[0].augments).toEqual({
      pickRank1Count: 2,
      auditMatchCount: 1,
      auditTruthTotalCount: 4,
      auditCorrectCount: 3,
      auditMissingCount: 1,
      auditFalsePositiveCount: 1,
      auditAutoInferredCorrectCount: 2,
      auditAutoInferredWrongCount: 1
    })
    // Fallback retry after 400 strips only audit keys while preserving regular telemetry
    expect(sentPayloads[1].augments).toEqual({ pickRank1Count: 2 })
    expect(sentPayloads[1].hud).toEqual({ drawerOpenCount: 1 })
    service.stop()
  })
})
