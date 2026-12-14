import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { sanitizeLcuMatchDetail } from '../src/main/data/cnStatsSanitizer'
import { parseCnStatsOverlay, parseCnStatsSummary } from '../src/shared/cnStatsSchema'
import { mergeCnOverlayIntoBundle } from '../src/main/data/cnOverlayFusion'
import { parseSeedBundle } from '../src/shared/seedBundleSchema'
import { rawCnMatch, seedPatch } from './helpers/cnStatsFixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

describe('independent client/server wire contract', () => {
  it('round-trips real sanitized payloads through the isolated service, SQLite and aggregator back into client fusion', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cn-protocol-'))
    const raw = rawCnMatch(), matches = []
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
        await aggregate(service.db, join(directory, 'stats'));
        const response = await fetch(base + '/api/v1/stats/latest.json', {
          headers: { 'X-HexBuddy-Stats-Features': 'styleAugmentItems' }, signal: AbortSignal.timeout(5000) });
        const summary = await fetch(base + '/api/v1/stats/summary.json', { signal: AbortSignal.timeout(5000) });
        console.log(JSON.stringify({ overlay: await response.json(), summary: await summary.json() }));
      } finally { await service.close(); }
    `
    try {
      await writeFile(join(directory, 'input.json'), JSON.stringify(matches))
      const output = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, directory],
        { timeout: 15_000, maxBuffer: 4_000_000 })
      const payload = JSON.parse(output.stdout)
      const overlay = parseCnStatsOverlay(payload.overlay), summary = parseCnStatsSummary(payload.summary)
      expect(summary).toMatchObject({ matchesCount: 120, playerSamples: 1200, coveredHeroes: 10,
        qualifiedAugmentStages: 40, qualifiedAugmentCombos: 60, qualifiedAugmentItems: 120 })
      expect(overlay).not.toBeNull()
      expect(overlay?.matchesCount).toBe(120)
      expect(overlay?.heroAugmentItems?.['22']?.['1048']).toContainEqual(['3031', 120, 120])
      expect(overlay?.styleAugmentItems?.AD_CRIT?.['1048']).toContainEqual(['3031', 1200, 600])
      expect(overlay?.heroAugmentItems?.['22']?.['1048']?.some(row => row[0] === '3006')).toBe(false)
      const base = readSeedBundle(), merged = mergeCnOverlayIntoBundle(base, overlay)
      expect(merged).not.toBe(base)
      expect(merged.heroAugmentStages?.['22']?.['1']).toEqual([['1048', 240, 240]])
      expect(merged.heroAugmentCombos?.['22']?.some(pair => pair.games === 240)).toBe(true)
      expect(merged.heroes['22'].topShoes?.[0].itemId).toBe('3006')
      expect(parseSeedBundle(merged)).not.toBeNull()
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
