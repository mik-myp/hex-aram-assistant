import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createCnStatsServer } from '../src/server.ts'
import { validateUsageTelemetryBatch } from '../src/telemetry.ts'

const CLIENT_A = '11111111-1111-4111-8111-111111111111'
const CLIENT_B = '22222222-2222-4222-8222-222222222222'
const READ_TOKEN = 'test-telemetry-read-token-secret'

function sampleProfile(overrides: Record<string, unknown> = {}) {
  return {
    resolutionBucket: '1920x1440',
    refreshBucket: '300+',
    hudDensity: 'detailed',
    overlayOpacity: 'solid',
    hudScaleBucket: 'normal',
    expItemOrder: 'hexbuddy',
    autoHideDuringCombat: true,
    autoHideWhenUnfocused: true,
    enableBenchBadges: true,
    enableThreePickBadges: true,
    enableFountainStrip: true,
    expEnabled: true,
    expSpellSync: true,
    expAutoSpellSync: true,
    expItemSets: true,
    expAutoAccept: true,
    expAutoSkipHonor: true,
    expAutoPlayAgain: true,
    expBenchSwap: true,
    expBenchSnipe: false,
    ...overrides
  }
}

test('usage telemetry validator rejects unknown keys, PII fields, and out-of-range counts', () => {
  assert.equal(validateUsageTelemetryBatch(null), null)
  assert.equal(validateUsageTelemetryBatch({ schemaVersion: 1, version: '1.1.5' }), null)
  assert.equal(
    validateUsageTelemetryBatch({
      schemaVersion: 1,
      version: '1.1.5',
      summonerName: 'LeakMe',
      hud: { drawerOpenCount: 1 }
    }),
    null
  )
  assert.equal(
    validateUsageTelemetryBatch({
      schemaVersion: 1,
      version: '1.1.5',
      hud: { drawerOpenCount: 999999 }
    }),
    null
  )
  assert.equal(
    validateUsageTelemetryBatch({
      schemaVersion: 1,
      version: '1.1.5',
      profile: sampleProfile({ resolutionBucket: '9999x9999' })
    }),
    null
  )
  const valid = validateUsageTelemetryBatch({
    schemaVersion: 1,
    version: '1.1.5-beta.2',
    hud: { drawerOpenCount: 3, manualRouteSwitchCount: 1 },
    augments: { pickRank1Count: 2, ocrIconFastHitCount: 4 },
    app: { launchCount: 1 },
    profile: sampleProfile()
  })
  assert.ok(valid)
  assert.equal(valid.metrics['hud.drawerOpenCount'], 3)
  assert.equal(valid.metrics['augments.pickRank1Count'], 2)
})

test('usage telemetry HTTP ingress aggregates daily counters/profiles and gates summary by Bearer token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-telemetry-'))
  const service = createCnStatsServer({
    host: '127.0.0.1',
    port: 0,
    dbPath: join(dir, 'matches.db'),
    outDir: join(dir, 'public'),
    aggregateIntervalMs: 60_000,
    trustProxy: false,
    telemetryReadToken: READ_TOKEN
  })
  await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', () => resolve()))
  const address = service.server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`

  try {
    // Reject invalid client UUID and unauthenticated summary access
    const badClient = await fetch(`${base}/api/v1/telemetry/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-HexBuddy-Client': 'not-a-uuid' },
      body: JSON.stringify({ schemaVersion: 1, version: '1.1.5', app: { launchCount: 1 } })
    })
    assert.equal(badClient.status, 400)

    const unauthSummary = await fetch(`${base}/api/v1/telemetry/summary`)
    assert.equal(unauthSummary.status, 401)

    const wrongTokenSummary = await fetch(`${base}/api/v1/telemetry/summary`, {
      headers: { Authorization: 'Bearer wrong-token' }
    })
    assert.equal(wrongTokenSummary.status, 401)

    // Ingest two batches from CLIENT_A and one from CLIENT_B
    const post = (clientId: string, body: object) =>
      fetch(`${base}/api/v1/telemetry/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-HexBuddy-Client': clientId },
        body: JSON.stringify(body)
      })

    assert.equal(
      (
        await post(CLIENT_A, {
          schemaVersion: 1,
          version: '1.1.5-beta.2',
          hud: { drawerOpenCount: 2, manualRouteSwitchCount: 1, shopCopyCount: 3 },
          augments: {
            pickRank1Count: 3,
            pickRank2Count: 1,
            rerollCount: 2,
            ocrIconFastHitCount: 3,
            ocrWinrtHitCount: 1,
            auditMatchCount: 2,
            auditExactMatchCount: 1,
            auditTruthTotalCount: 8,
            auditCorrectCount: 7,
            auditMissingCount: 1,
            auditFalsePositiveCount: 1,
            auditAutoInferredCorrectCount: 3,
            auditAutoInferredWrongCount: 1
          },
          app: { launchCount: 1, matchCompletedCount: 1, tabHeroDetailCount: 2 },
          profile: sampleProfile({ expEnabled: true, expItemOrder: 'hexbuddy' })
        })
      ).status,
      200
    )

    assert.equal(
      (
        await post(CLIENT_A, {
          schemaVersion: 1,
          version: '1.1.5-beta.2',
          hud: { drawerOpenCount: 1 },
          augments: { pickRank1Count: 1, ocrIconFusionHitCount: 2 },
          app: { matchCompletedCount: 1 }
        })
      ).status,
      200
    )

    assert.equal(
      (
        await post(CLIENT_B, {
          schemaVersion: 1,
          version: '1.1.5-beta.2',
          hud: { drawerOpenCount: 4 },
          augments: { pickRank3Count: 1, ocrWinrtHitCount: 2 },
          app: { launchCount: 1, onboardingSkippedCount: 1 },
          profile: sampleProfile({
            resolutionBucket: '2560x1440',
            expEnabled: false,
            expItemOrder: 'wegame'
          })
        })
      ).status,
      200
    )

    const summaryRes = await fetch(`${base}/api/v1/telemetry/summary?days=7`, {
      headers: { Authorization: `Bearer ${READ_TOKEN}` }
    })
    assert.equal(summaryRes.status, 200)
    const summary = (await summaryRes.json()) as {
      totals: {
        uniqueClientDays: number
        profileSamples: number
        counters: Record<string, number>
        augmentAdoption: { totalRankedPicks: number; rank1Pct: number }
        ocrPathShare: { totalHits: number; iconFastPct: number }
        augmentAudit: {
          auditedMatches: number
          exactMatchPct: number
          truthTotal: number
          recallPct: number
          precisionPct: number
          missPct: number
          falsePositivePct: number
          autoInferredPrecisionPct: number
        }
      }
      profileDistribution: {
        enums: Record<string, Record<string, number>>
        booleans: Record<string, { enabled: number; total: number; rate: number }>
      }
    }

    assert.equal(summary.totals.uniqueClientDays, 2)
    assert.equal(summary.totals.profileSamples, 2)
    assert.equal(summary.totals.counters['hud.drawerOpenCount'], 7)
    assert.equal(summary.totals.counters['app.matchCompletedCount'], 2)
    assert.equal(summary.totals.augmentAdoption.totalRankedPicks, 6)
    assert.equal(summary.totals.augmentAdoption.rank1Pct, 66.7)
    assert.equal(summary.totals.ocrPathShare.totalHits, 8)
    assert.equal(summary.totals.ocrPathShare.iconFastPct, 37.5)
    assert.equal(summary.totals.augmentAudit.auditedMatches, 2)
    assert.equal(summary.totals.augmentAudit.exactMatchPct, 50)
    assert.equal(summary.totals.augmentAudit.truthTotal, 8)
    assert.equal(summary.totals.augmentAudit.recallPct, 87.5)
    assert.equal(summary.totals.augmentAudit.precisionPct, 87.5)
    assert.equal(summary.totals.augmentAudit.missPct, 12.5)
    assert.equal(summary.totals.augmentAudit.falsePositivePct, 12.5)
    assert.equal(summary.totals.augmentAudit.autoInferredPrecisionPct, 75)
    assert.equal(summary.profileDistribution.enums.resolutionBucket['1920x1440'], 1)
    assert.equal(summary.profileDistribution.enums.resolutionBucket['2560x1440'], 1)
    assert.equal(summary.profileDistribution.enums.expItemOrder.hexbuddy, 1)
    assert.equal(summary.profileDistribution.enums.expItemOrder.wegame, 1)
    assert.equal(summary.profileDistribution.booleans.expEnabled.rate, 50)
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
