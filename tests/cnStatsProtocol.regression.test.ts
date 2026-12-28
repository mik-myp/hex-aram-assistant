import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { CnStatsCollector } from '../src/main/data/cnStatsCollector'
import { fetchCnJson } from '../src/main/data/cnStatsHttp'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { sanitizeLcuMatchDetail } from '../src/main/data/cnStatsSanitizer'
import { parseCnStatsOverlay, parseCnStatsSummary } from '../src/shared/cnStatsSchema'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { rawCnMatch, seedPatch } from './helpers/cnStatsFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

describe('independent client/server wire contract', () => {
  it('keeps the style extension header unchanged and negotiates skill orders independently', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      await fetchCnJson(
        'https://stats.example.com/api/v1/stats/latest.json',
        1024,
        new AbortController().signal,
        () => true
      )
      expect(fetchSpy.mock.calls[0][1]?.headers).toEqual({
        'X-HexBuddy-Stats-Features': 'styleAugmentItems',
        'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders',
        'X-HexBuddy-Stats-Features-V3': 'heroStyleBuilds',
        'X-HexBuddy-Stats-Features-V4': 'heroDecisions'
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('round-trips real sanitized payloads through the isolated service, SQLite and aggregator back into client fusion', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cn-protocol-'))
    const raw = rawCnMatch(),
      matches = []
    for (let index = 0; index < 120; index++) {
      raw.gameDuration = 1300 + index
      matches.push(sanitizeLcuMatchDetail(raw))
    }
    const serviceUrl = pathToFileURL(resolve('server/cn-stats/src/server.ts')).href
    const aggregatorUrl = pathToFileURL(resolve('server/cn-stats/src/aggregator.ts')).href
    const script = `
      import { createCnStatsServer } from ${JSON.stringify(serviceUrl)};
      import { aggregate } from ${JSON.stringify(aggregatorUrl)};
      import { readFile } from 'node:fs/promises';
      import { join } from 'node:path';
      const directory = process.argv[1];
      const matches = JSON.parse(await readFile(join(directory, 'input.json'), 'utf8'));
      const service = createCnStatsServer({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'matches.db'),
        outDir: join(directory, 'stats'), trustProxy: true, aggregateIntervalMs: 1800000 });
      await new Promise(resolve => service.server.listen(0, '127.0.0.1', resolve));
      try {
        const base = 'http://127.0.0.1:' + service.server.address().port;
        for (let i = 0; i < matches.length; i++) {
          const client = '12345678-1234-4234-8234-' + String(Math.floor(i / 40)).padStart(12, '0');
          const r = await fetch(base + '/api/v1/matches/ingest', { method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-HexBuddy-Client': client, 'X-Real-IP': '192.0.2.' + (i + 1) },
            body: JSON.stringify(matches[i]), signal: AbortSignal.timeout(5000) });
          if (r.status !== 200) throw new Error('Ingest failed: ' + r.status);
        }
        const enriched = structuredClone(matches[0]);
        enriched.participants[0].skillOrder = 'QWE';
        const duplicate = await fetch(base + '/api/v1/matches/ingest', { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-HexBuddy-Client': '12345678-1234-4234-8234-000000000000' },
          body: JSON.stringify(enriched), signal: AbortSignal.timeout(5000) });
        if (duplicate.status !== 200 || !(await duplicate.json()).deduplicated) throw new Error('Skill-order enrichment did not deduplicate');
        await aggregate(service.db, join(directory, 'stats'));
        const headers = [
          {},
          { 'X-HexBuddy-Stats-Features': 'styleAugmentItems' },
          { 'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders' }
        ];
        const overlays = await Promise.all(headers.map(async requestHeaders => {
          const response = await fetch(base + '/api/v1/stats/latest.json', { headers: requestHeaders, signal: AbortSignal.timeout(5000) });
          return await response.json();
        }));
        const summary = await fetch(base + '/api/v1/stats/summary.json', { signal: AbortSignal.timeout(5000) });
        const index = await fetch(base + '/api/v1/stats/index.json', { signal: AbortSignal.timeout(5000) });
        console.log(JSON.stringify({ overlays, summary: await summary.json(), index: await index.json() }));
      } finally { await service.close(); }
    `
    try {
      await writeFile(join(directory, 'input.json'), JSON.stringify(matches))
      const output = await promisify(execFile)(
        process.execPath,
        ['--input-type=module', '-e', script, directory],
        { timeout: 15_000, maxBuffer: 4_000_000 }
      )
      const payload = JSON.parse(output.stdout)
      const [legacy, v1, v2] = payload.overlays.map(parseCnStatsOverlay)
      const summary = parseCnStatsSummary(payload.summary)
      expect(Object.keys(payload.summary).sort()).toEqual([
        'coveredHeroes',
        'generatedAt',
        'matchesCount',
        'patch',
        'playerSamples',
        'qualifiedAugmentCombos',
        'qualifiedAugmentItems',
        'qualifiedAugmentStages',
        'schemaVersion'
      ])
      expect(Object.keys(payload.index).sort()).toEqual([
        'activePatch',
        'generatedAt',
        'latestPatch',
        'patches',
        'schemaVersion',
        'totalMatchesCount'
      ])
      expect(summary).toMatchObject({
        matchesCount: 120,
        playerSamples: 1200,
        coveredHeroes: 10,
        qualifiedAugmentStages: 40,
        qualifiedAugmentCombos: 60,
        qualifiedAugmentItems: 120
      })
      expect(legacy).not.toBeNull()
      expect(v1).not.toBeNull()
      expect(v2).not.toBeNull()
      expect(legacy?.styleAugmentItems).toBeUndefined()
      expect(legacy?.heroSkillOrders).toBeUndefined()
      expect(v1?.styleAugmentItems?.AD_CRIT?.['1048']).toContainEqual(['3031', 1200, 600])
      expect(v1?.heroSkillOrders).toBeUndefined()
      expect(v2?.styleAugmentItems?.AD_CRIT?.['1048']).toContainEqual(['3031', 1200, 600])
      expect(v2?.heroSkillOrders?.['22']).toContainEqual(['QWE', 1, 1])
      expect(v2?.matchesCount).toBe(120)
      expect(v2?.heroAugmentItems?.['22']?.['1048']).toContainEqual(['3031', 120, 120])
      expect(
        v2?.heroAugmentItems?.['22']?.['1048']?.some(
          (row: [string, number, number]) => row[0] === '3006'
        )
      ).toBe(false)
      const base = readSeedBundle(),
        merged = mergeCnOverlayIntoBundle(base, v2)
      expect(merged).not.toBe(base)
      expect(merged.heroAugmentStages?.['22']?.['1']).toEqual([['1048', 240, 240]])
      expect(merged.heroAugmentCombos?.['22']?.some((pair) => pair.games === 240)).toBe(true)
      expect(merged.heroes['22'].topShoes?.[0].itemId).toBe('3006')
      expect(parseSeedBundle(merged)).not.toBeNull()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('probes health capabilities, attaches skill orders only when supported, and retries once without them after HTTP 400', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cn-protocol-downgrade-'))
    const prefs = {
      ...DEFAULT_USER_PREFERENCES,
      enableCnStatsContribution: true,
      cnStatsEndpoint: 'https://stats.example.com'
    }
    const detail = rawCnMatch()
    detail.participants = detail.participants.map((player, index) => ({
      ...player,
      participantId: index + 1
    }))
    const timeline = {
      frames: [
        {
          events: [1, 2, 3, 1].map((skillSlot, index) => ({
            type: 'SKILL_LEVEL_UP',
            levelUpType: 'NORMAL',
            participantId: 1,
            skillSlot,
            timestamp: index * 1000
          }))
        }
      ]
    }
    const read = async (_credentials: unknown, path: string): Promise<unknown> => {
      if (path.includes('current-summoner'))
        return { games: { games: [{ gameId: detail.gameId, queueId: 2400 }] } }
      if (path.includes('game-timelines')) return timeline
      return detail
    }
    const uploads: Record<string, unknown>[] = []
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/health'))
        return new Response(JSON.stringify({ ok: true, ingestFeatures: ['skillOrder'] }))
      uploads.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return uploads.length === 1
        ? new Response('', { status: 400 })
        : new Response(JSON.stringify({ ok: true, deduplicated: false }))
    }
    const collector = new CnStatsCollector({
      statePath: join(directory, 'state.json'),
      preferences: () => prefs,
      read,
      fetch: fetcher,
      log: () => {}
    })
    try {
      await collector.init()
      collector.onPhase('Lobby', { port: '12345', token: 'private-lcu-token' })
      await collector.flush()
      expect(uploads).toHaveLength(2)
      expect(uploads[0].matchHash).toBe(uploads[1].matchHash)
      expect((uploads[0].participants as Array<Record<string, unknown>>)[0].skillOrder).toBe('QWE')
      expect((uploads[1].participants as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
        'skillOrder'
      )
      expect(collector.state.value.totalContributedMatches).toBe(1)
      expect(JSON.stringify(uploads)).not.toMatch(/private-lcu-token|summonerName|gameId/)
    } finally {
      collector.stop()
      await collector.flush()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('treats a server without ingestFeatures as legacy and never reads timelines', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cn-protocol-legacy-'))
    const prefs = {
      ...DEFAULT_USER_PREFERENCES,
      enableCnStatsContribution: true,
      cnStatsEndpoint: 'https://old.example.com'
    }
    const paths: string[] = []
    const read = async (_credentials: unknown, path: string): Promise<unknown> => {
      paths.push(path)
      if (path.includes('current-summoner'))
        return { games: { games: [{ gameId: 123, queueId: 2400 }] } }
      return rawCnMatch()
    }
    const uploads: Record<string, unknown>[] = []
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/health'))
        return new Response(JSON.stringify({ ok: true }))
      uploads.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(JSON.stringify({ ok: true, deduplicated: false }))
    }
    const collector = new CnStatsCollector({
      statePath: join(directory, 'state.json'),
      preferences: () => prefs,
      read,
      fetch: fetcher,
      log: () => {}
    })
    try {
      await collector.init()
      collector.onPhase('Lobby', { port: '12345', token: 'private-lcu-token' })
      await collector.flush()
      expect(paths.some((path) => path.includes('game-timelines'))).toBe(false)
      expect((uploads[0].participants as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
        'skillOrder'
      )
    } finally {
      collector.stop()
      await collector.flush()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
