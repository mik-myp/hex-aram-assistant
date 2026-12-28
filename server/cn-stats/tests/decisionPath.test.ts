import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { openDatabase, ingest } from '../src/db.ts'
import { aggregate } from '../src/aggregator.ts'
import { adminStatsPaths, buildAdminCnStatsExplorer } from '../src/adminData.ts'
import { createCnStatsServer } from '../src/server.ts'
import { matchHash, validateMatch } from '../src/validator.ts'
import type { Match } from '../src/types.ts'

function decisionFixture(offset = 0, patch = '16.24'): Match {
  const players: Match['participants'] = [
    ...[22, 1, 54, 81, 145].map((hero, idx) => ({
      teamId: 100 as const,
      championId: String(hero),
      win: true,
      spells: ['4', '32'] as [string, string],
      items: idx === 0 ? ['3031', '3085', '3006'] : ['3089', '3020'],
      augments: ['1048', '1045'],
      ...(idx === 0
        ? {
            decisionPath: {
              items: ['3031', '3085'],
              picks: [
                ['1048', 0],
                ['1045', 1]
              ] as [string, number][]
            }
          }
        : {})
    })),
    ...[238, 51, 8, 16, 36].map((hero) => ({
      teamId: 200 as const,
      championId: String(hero),
      win: false,
      spells: ['4', '32'] as [string, string],
      items: ['3089', '3020'],
      augments: ['1048', '1045']
    }))
  ]
  const base = {
    schemaVersion: 1 as const,
    patch,
    queueId: 2400 as const,
    gameMode: 'KIWI' as const,
    mapId: 12 as const,
    gameDurationSec: 900 + offset,
    gameCreationBucket: 500000 + offset,
    participants: players
  }
  return { ...base, matchHash: matchHash(base) }
}

test('validates decisionPath, aggregates .v4 heroDecisions, and exposes decisionHeroes via admin-meta.json without parsing .v4', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hexbuddy-v4-'))
  const db = openDatabase(join(dir, 'matches.db'))
  try {
    const valid = decisionFixture(0)
    assert(validateMatch(valid))

    // Reject non-monotonic pick positions
    const badPicks = structuredClone(valid)
    badPicks.participants[0].decisionPath = {
      items: ['3031', '3085'],
      picks: [
        ['1048', 2],
        ['1045', 1]
      ]
    }
    assert.equal(validateMatch(badPicks), null)

    for (let i = 0; i < 6; i++) ingest(db, decisionFixture(i), randomUUID())
    const outDir = join(dir, 'stats')
    await aggregate(db, outDir, () => false, 5, '16.24')

    // Admin explorer reads decisionHeroes from admin-meta.json even if .v4 is removed
    await rm(join(outDir, '16.24', 'cn-overlay.json.v4'), { force: true })
    await rm(join(outDir, 'latest.json.v4'), { force: true })
    const explorer = buildAdminCnStatsExplorer(db, outDir, '16.24')
    assert.equal(explorer.decisionHeroes, 1)
    assert.equal(explorer.heroes.length, 10)

    // Win32 path construction stays under the requested patch directory and never includes .v4
    const winPaths = adminStatsPaths('C:\\srv\\stats', '16.24', win32.join)
    assert.equal(winPaths.adminMeta[0], 'C:\\srv\\stats\\16.24\\admin-meta.json')
    assert(winPaths.overlay.every((p) => !p.includes('.v4')))
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('falls back from missing .v4 to .v3 (preserving heroStyleBuilds & heroSkillOrders) during deploy window', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hexbuddy-v4-fallback-'))
  const service = createCnStatsServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(dir, 'matches.db'),
    outDir: join(dir, 'stats'),
    trustProxy: true,
    aggregateIntervalMs: 1_800_000,
    minLatestMatches: 5
  })
  try {
    await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', resolve))
    const address = service.server.address()
    assert(address && typeof address !== 'string')
    const baseUrl = `http://127.0.0.1:${address.port}`
    for (let i = 0; i < 10; i++) {
      const m = decisionFixture(i)
      m.participants[0].skillOrder = 'QWE'
      ingest(service.db, m, randomUUID())
    }
    await service.runAggregation()
    // Simulate a server restart/upgrade before .v4 files exist
    await rm(join(dir, 'stats', 'latest.json.v4'), { force: true })
    await rm(join(dir, 'stats', 'latest.json.v4.gz'), { force: true })
    const res = await fetch(`${baseUrl}/api/v1/stats/latest.json`, {
      headers: {
        'Accept-Encoding': 'identity',
        'X-HexBuddy-Stats-Features': 'styleAugmentItems',
        'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders',
        'X-HexBuddy-Stats-Features-V3': 'heroStyleBuilds',
        'X-HexBuddy-Stats-Features-V4': 'heroDecisions'
      }
    })
    assert.equal(res.status, 200)
    const body = (await res.json()) as Record<string, unknown>
    assert(Object.hasOwn(body, 'heroSkillOrders'))
    assert(Object.hasOwn(body, 'heroStyleBuilds'))
    // Verify corrupt .v4 is never required by admin
    await writeFile(join(dir, 'stats', '16.24', 'cn-overlay.json.v4'), '{not-json')
    const explorer = buildAdminCnStatsExplorer(service.db, join(dir, 'stats'), '16.24')
    assert.equal(explorer.decisionHeroes, 1)
  } finally {
    await service.close()
    await rm(dir, { recursive: true, force: true })
  }
})
