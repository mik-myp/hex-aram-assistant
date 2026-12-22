import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { it } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { aggregate } from '../src/aggregator.ts'
import { ingest, openDatabase } from '../src/db.ts'
import { createCnStatsServer } from '../src/server.ts'
import { inferInventoryStyle, StyleAugmentItemCounts } from '../src/styleAugmentItems.ts'
import type { BuildStyle, Overlay } from '../src/types.ts'
import { fixture } from './fixtures.ts'

it('infers all six styles from completed gear and gives two support/crit cores precedence', () => {
  const catalog: Record<string, BuildStyle> = {
    a: 'AP',
    b: 'AD_CRIT',
    c: 'AD_ONHIT',
    d: 'AD_CASTER',
    e: 'TANK',
    f: 'SUPPORT',
    g: 'SUPPORT',
    h: 'AD_CRIT'
  }
  for (const [id, style] of Object.entries(catalog))
    assert.equal(inferInventoryStyle([id], catalog), style)
  assert.equal(inferInventoryStyle(['f', 'g', 'a', 'b'], catalog), 'SUPPORT')
  assert.equal(inferInventoryStyle(['b', 'h', 'd', 'e'], catalog), 'AD_CRIT')
  assert.equal(inferInventoryStyle(['f', 'f', 'a', 'a'], catalog), 'AP')
  assert.equal(inferInventoryStyle(['unknown'], catalog), null)
  const counts = new StyleAugmentItemCounts(),
    player = fixture().participants[0]
  for (let i = 0; i < 9; i++) counts.add(player, ['3031'], { '3031': 'AD_CRIT' })
  assert.deepEqual(counts.rows(), {})
  counts.add(player, ['3031'], { '3031': 'AD_CRIT' })
  assert.deepEqual(counts.rows(), {
    AD_CRIT: {
      '1048': [['3031', 10, 10]],
      '1205': [['3031', 10, 10]],
      '2157': [['3031', 10, 10]],
      '3134': [['3031', 10, 10]]
    }
  })
})

it('aggregates across heroes with raw counts, excludes boots/components and separates patch snapshots', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cn-style-')),
    db = openDatabase(join(directory, 'matches.db'))
  try {
    for (let i = 0; i < 5; i++) ingest(db, fixture(i), randomUUID())
    ingest(db, fixture(10, '16.22'), randomUUID())
    await aggregate(db, join(directory, 'stats'))
    const current: Overlay = JSON.parse(
      await readFile(join(directory, 'stats', '16.23', 'cn-overlay.json'), 'utf8')
    )
    const old: Overlay = JSON.parse(
      await readFile(join(directory, 'stats', '16.22', 'cn-overlay.json'), 'utf8')
    )
    assert.equal(current.schemaVersion, 1)
    assert.deepEqual(current.styleAugmentItems?.AD_CRIT?.['1048'], [
      ['3031', 50, 25],
      ['3072', 50, 25],
      ['3085', 50, 25]
    ])
    assert.deepEqual(old.styleAugmentItems?.AD_CRIT?.['1048'], [
      ['3031', 10, 5],
      ['3072', 10, 5],
      ['3085', 10, 5]
    ])
    assert(!JSON.stringify(current.styleAugmentItems).includes('3006'))
    assert(!JSON.stringify(current.styleAugmentItems).includes('1036'))
  } finally {
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it('negotiates the optional table without breaking exact-schema v1 clients, ETags, HEAD or gzip', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cn-style-http-'))
  const service = createCnStatsServer({
    host: '127.0.0.1',
    port: 0,
    dbPath: join(directory, 'matches.db'),
    outDir: join(directory, 'stats'),
    trustProxy: false,
    aggregateIntervalMs: 1_800_000
  })
  await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', resolve))
  const address = service.server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  try {
    ingest(service.db, fixture(), randomUUID())
    await service.runAggregation()
    const patchDirectory = join(directory, 'stats', '16.23')
    const legacyPayload = await readFile(join(patchDirectory, 'cn-overlay.json.legacy'))
    const legacyGzipPayload = await readFile(join(patchDirectory, 'cn-overlay.json.legacy.gz'))
    assert(!Object.hasOwn(JSON.parse(legacyPayload.toString('utf8')), 'styleAugmentItems'))
    assert.deepEqual(gunzipSync(legacyGzipPayload), legacyPayload)
    const latestLegacy = await readFile(join(directory, 'stats', 'latest.json.legacy'))
    const latestGzipLegacy = await readFile(join(directory, 'stats', 'latest.json.legacy.gz'))
    assert.deepEqual(gunzipSync(latestGzipLegacy), latestLegacy)
    for (const name of ['latest.json', '16.23/cn-overlay.json']) {
      const url = `${origin}/api/v1/stats/${name}`
      const legacy = await fetch(url, { signal: AbortSignal.timeout(5000) })
      assert(!Object.hasOwn(await legacy.json(), 'styleAugmentItems'))
      for (const encoding of ['gzip', 'identity']) {
        const headers = {
          'X-HexBuddy-Stats-Features': 'styleAugmentItems',
          'Accept-Encoding': encoding
        }
        const full = await fetch(url, { headers, signal: AbortSignal.timeout(5000) })
        assert.notEqual(full.headers.get('etag'), legacy.headers.get('etag'))
        assert.match(full.headers.get('vary')!, /X-HexBuddy-Stats-Features/)
        assert.equal((await full.json()).styleAugmentItems.AD_CRIT['1048'][0][1], 10)
        const cached = await fetch(url, {
          headers: { ...headers, 'If-None-Match': full.headers.get('etag')! },
          signal: AbortSignal.timeout(5000)
        })
        assert.equal(cached.status, 304)
        const head = await fetch(url, {
          method: 'HEAD',
          headers,
          signal: AbortSignal.timeout(5000)
        })
        assert.equal(head.headers.get('etag'), full.headers.get('etag'))
        assert.equal(await head.text(), '')
      }
    }
  } finally {
    await service.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it('serves legacy-only overlay snapshots to v1 clients during directory upgrades', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cn-style-upgrade-'))
  const service = createCnStatsServer({
    host: '127.0.0.1',
    port: 0,
    dbPath: join(directory, 'matches.db'),
    outDir: join(directory, 'stats'),
    trustProxy: false,
    aggregateIntervalMs: 1_800_000
  })
  await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', resolve))
  const address = service.server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const patchDirectory = join(directory, 'stats', '16.23')
  const payload = JSON.stringify({
    schemaVersion: 1,
    patch: '16.23',
    generatedAt: '2026-12-14T00:00:00.000Z',
    matchesCount: 12,
    playerSamples: 12,
    heroes: { '22': [12, 6] }
  })
  try {
    await mkdir(patchDirectory, { recursive: true })
    await writeFile(join(patchDirectory, 'cn-overlay.json'), payload)
    await writeFile(join(patchDirectory, 'cn-overlay.json.gz'), gzipSync(payload))

    for (const encoding of ['identity', 'gzip']) {
      const url = `${origin}/api/v1/stats/16.23/cn-overlay.json`
      const headers = encoding === 'gzip' ? { 'Accept-Encoding': 'gzip' } : {}
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).patch, '16.23')
      assert.ok(response.headers.get('etag'))
      if (encoding === 'gzip') assert.equal(response.headers.get('content-encoding'), 'gzip')

      const cached = await fetch(url, {
        headers: { ...headers, 'If-None-Match': response.headers.get('etag')! },
        signal: AbortSignal.timeout(5000)
      })
      assert.equal(cached.status, 304)
      assert.equal(cached.headers.get('etag'), response.headers.get('etag'))
    }
  } finally {
    await service.close()
    await rm(directory, { recursive: true, force: true })
  }
})
