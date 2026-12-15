import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { it } from 'node:test'
import { CATALOG_PATCH, MIN_LATEST_MATCHES, selectActivePatch } from '../src/aggregator.ts'
import { loadConfig } from '../src/config.ts'
import { ingest } from '../src/db.ts'
import { createCnStatsServer } from '../src/server.ts'
import { fixture } from './fixtures.ts'

it('selects a numeric newest qualified patch, otherwise most matches with a newest tie break; validates configuration', () => {
  assert.equal(MIN_LATEST_MATCHES, 30)
  assert.equal(selectActivePatch([]), null)
  const rows = [{ patch: '16.9', matchesCount: 29 }, { patch: '16.10', matchesCount: 29 }]
  assert.equal(selectActivePatch(rows)?.patch, '16.10')
  assert.equal(selectActivePatch([{ ...rows[0], matchesCount: 30 }, rows[1]])?.patch, '16.9')
  assert.equal(selectActivePatch(rows, 10)?.patch, '16.10')
  assert.equal(loadConfig({}).minLatestMatches, 30)
  assert.equal(loadConfig({ MIN_LATEST_MATCHES: '50' }).minLatestMatches, 50)
  for (const raw of ['0', '-1', '1.5', 'Infinity', '100000001']) assert.throws(() => loadConfig({ MIN_LATEST_MATCHES: raw }))
})

it('keeps 136 old / 4 new matches stable across all public contracts, then switches exactly at 30 with pure versioned files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cn-index-'))
  const outDir = join(directory, 'stats')
  const service = createCnStatsServer({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'matches.db'),
    outDir, trustProxy: false, aggregateIntervalMs: 1_800_000 })
  await new Promise<void>(resolve => service.server.listen(0, '127.0.0.1', resolve))
  const address = service.server.address(); assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const get = (path: string, options: RequestInit = {}) => fetch(`${origin}/api/v1/${path}`,
    { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) })
  try {
    for (let i = 0; i < 136; i++) assert.equal(ingest(service.db, fixture(i, '16.23'), randomUUID()), 'inserted')
    for (let i = 0; i < 4; i++) ingest(service.db, fixture(i, '16.24'), randomUUID())
    await service.runAggregation()
    const indexResponse = await get('stats/index.json', { headers: { 'Accept-Encoding': 'identity' } })
    const index = await indexResponse.json()
    assert.equal(indexResponse.headers.get('cache-control'), 'public, max-age=300')
    assert.deepEqual(index.patches.map((row: { patch: string; matchesCount: number }) => [row.patch, row.matchesCount]),
      [['16.24', 4], ['16.23', 136]])
    assert.equal(index.activePatch, '16.23'); assert.equal(index.latestPatch, '16.24'); assert.equal(index.totalMatchesCount, 140)
    assert.equal(index.patches[0].playerSamples, 40)
    assert.deepEqual(JSON.parse(gunzipSync(await readFile(join(outDir, 'index.json.gz'))).toString()), index)
    const gzip = await get('stats/index.json', { headers: { 'Accept-Encoding': 'gzip' } })
    assert.equal(gzip.headers.get('content-encoding'), 'gzip'); assert.deepEqual(await gzip.json(), index)
    assert.notEqual(gzip.headers.get('etag'), indexResponse.headers.get('etag'))
    assert.equal((await get('stats/index.json', { headers: { 'Accept-Encoding': 'identity',
      'If-None-Match': indexResponse.headers.get('etag')! } })).status, 304)
    const head = await get('stats/index.json', { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } })
    assert.equal(head.headers.get('etag'), indexResponse.headers.get('etag')); assert.equal(await head.text(), '')
    assert.deepEqual(await (await get('health')).json(), { ok: true, schemaVersion: 1,
      ingestFeatures: ['skillOrder'], overlayFeatures: ['styleAugmentItems', 'heroSkillOrders'],
      patch: '16.23', matchesCount: 136, activePatch: '16.23', latestPatch: '16.24',
      catalogPatch: CATALOG_PATCH, totalMatchesCount: 140,
      patches: [{ patch: '16.24', matchesCount: 4 }, { patch: '16.23', matchesCount: 136 }] })
    for (const name of ['latest.json', 'summary.json']) assert.equal((await (await get(`stats/${name}`)).json()).patch, '16.23')
    assert.equal((await (await get('stats/16.24/cn-overlay.json')).json()).matchesCount, 4)
    assert.equal((await (await get('stats/16.24/summary.json')).json()).matchesCount, 4)
    for (let i = 4; i < 30; i++) ingest(service.db, fixture(i, '16.24'), randomUUID())
    await service.runAggregation()
    for (const name of ['latest.json', 'summary.json']) {
      const value = await (await get(`stats/${name}`)).json()
      assert.equal(value.patch, '16.24'); assert.equal(value.matchesCount, 30)
    }
    const health = await (await get('health')).json()
    assert.equal(health.patch, '16.24'); assert.equal(health.matchesCount, 30); assert.equal(health.totalMatchesCount, 166)
    assert.equal((await (await get('stats/index.json')).json()).activePatch, '16.24')
    assert.equal((await (await get('stats/16.23/cn-overlay.json')).json()).matchesCount, 136)
  } finally { await service.close(); await rm(directory, { recursive: true, force: true }) }
})
