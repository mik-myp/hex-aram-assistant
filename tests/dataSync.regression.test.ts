import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd(), getPath: () => paths.userData }
}))
import { DataSyncService } from '../src/main/data/syncService'
import { remoteExtensions } from '../src/main/data/remoteDataset'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

const datasetPath = 'patches/regression/normal'
const fingerprint = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
let service: DataSyncService
let responses: Record<string, unknown>
let missing: Set<string>
let broken: Set<string>

beforeEach(async () => {
  paths.userData = await mkdtemp(join(tmpdir(), 'hexbuddy-sync-test-'))
  service = new DataSyncService()
  const initial = await service.init()
  initial.meta.availableDatasets = [
    {
      id: 'regression-normal',
      patch: 'regression',
      mode: 'normal',
      modeLabel: '常规',
      path: datasetPath,
      bandsAvailable: true,
      activeBand: 'all',
      matchesValid: 12345
    }
  ]
  const rawHero = {
    name: '测试英雄',
    title: '测试',
    games: 2000,
    wins: 1200,
    win_rate: 0.6,
    pick_rate: 0.1,
    rank: 1
  }
  responses = {
    'latest.json': {},
    [`${datasetPath}/meta.json`]: {
      excluded_augments: { '1337': 'replaced' },
      components: { core: { reused_from: { patch: '16.22' } } }
    },
    [`${datasetPath}/augments.json`]: { '1001': { name: '泰坦的坚决', rarity: 'gold' } }
  }
  for (const [prefix, n] of [
    [datasetPath, 200],
    [`${datasetPath}/bands/high`, 100]
  ] as const) {
    Object.assign(responses, {
      [`${prefix}/heroes.json`]: { '222': rawHero },
      [`${prefix}/hero_augments.json`]: { '222': { '1001': { games: n, wins: n / 2 } } },
      [`${prefix}/core_builds.json`]: { '222': [{ items: ['3031'], games: n, wins: n / 2 }] },
      [`${prefix}/hero_items.json`]: { '222': { '3031': { games: n, wins: n / 2 } } },
      [`${prefix}/hero_augment_items.json`]: {
        '222': { '1001': { items: [{ item: '3031', name: '无尽之刃', games: n, wins: n / 2 }] } }
      },
      [`${prefix}/hero_spells.json`]: { '222': { '4_32': { games: n, wins: n / 2 } } }
    })
  }
  missing = new Set()
  broken = new Set()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const relPath = url.startsWith('https://ddragon.leagueoflegends.com/')
        ? url
        : new URL(url).pathname.split('/aramhex-data@main/')[1]
      if (broken.has(relPath)) return new Response('', { status: 503 })
      if (missing.has(relPath) || !(relPath in responses)) return new Response('', { status: 404 })
      return new Response(JSON.stringify(responses[relPath]), { status: 200 })
    })
  )
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(paths.userData, { recursive: true, force: true })
})

describe('latest default dataset sync and cache migration', () => {
  it.each([{}, { meta: { seq: 999999 } }, { meta: { seq: 999999 }, heroes: null }])(
    'BUG-012 falls back to bundled data for structurally invalid cached JSON (%j)',
    async (invalid) => {
      await writeFile(join(paths.userData, 'cached-seed-bundle-v2.json'), JSON.stringify(invalid))
      const restoredService = new DataSyncService()
      const restored = await restoredService.init()
      expect(restored.meta.fromSource).toBe('bundled')
      expect(Object.keys(restored.heroes).length).toBeGreaterThan(0)
      await restoredService['opQueue']
    }
  )
  it('syncs every recommendation table and optional top-5% high-band counts from latest.json', async () => {
    prepareMechanicsSync('regression')
    responses[`${datasetPath}/bands/high/heroes.json`] = {
      '222': {
        name: '金克丝',
        title: '暴走萝莉',
        games: 500,
        wins: 270,
        win_rate: 0.54,
        pick_rate: 0.05,
        rank: 1
      }
    }
    responses[`${datasetPath}/bands/high/hero_augments.json`] = {
      '222': { '1001': { games: 150, wins: 90 } }
    }
    const result = await service.checkAndSync()
    expect(result.updated).toBe(true)
    const n = 200
    const next = service.getBundle()
    expect(next.meta.patch).toBe('regression')
    expect(next.excludedAugmentIds).toEqual(['1337'])
    expect(next.componentSources?.core).toContain('16.22')
    expect(next.heroAugmentStages).toBeUndefined()
    expect(next.meta.activeBand).toBe('all')
    expect(
      vi
        .mocked(fetch)
        .mock.calls.every(([url]) => !/index\.json|bands\/(casual|mid|top)/.test(String(url)))
    ).toBe(true)
    expect(next.heroBaseRatesHigh?.['222']).toBeCloseTo((270 + 150) / (500 + 300), 4)
    expect(next.heroAugmentsHigh?.['222']).toEqual([['1001', 150, 90]])
    expect(Object.keys(next.heroes)).toEqual(['222'])
    expect(next.heroAugments['222']).toEqual([['1001', n, n / 2, 0]])
    expect(next.coreBuilds['222'][0].games).toBe(n)
    expect(Object.keys(next.heroItems)).toHaveLength(1)
    expect(next.heroItems['222']).toEqual([['3031', n, n / 2]])
    expect(Object.keys(next.heroAugmentItems)).toHaveLength(1)
    expect(next.heroAugmentItems['222']).toEqual({ '1001': [['3031', '无尽之刃', n, n / 2]] })
    expect(Object.keys(next.heroSpells)).toHaveLength(1)
    expect(next.heroSpells['222']).toEqual([['4_32', n, n / 2]])
  })

  it('clears unavailable optional tables instead of retaining stale stats', async () => {
    prepareMechanicsSync()
    const files = [
      'core_builds.json',
      'hero_items.json',
      'hero_augment_items.json',
      'hero_spells.json'
    ]
    for (const file of files) missing.add(`${datasetPath}/${file}`)
    await service.checkAndSync()
    const next = service.getBundle()
    expect(Object.keys(next.coreBuilds)).toHaveLength(0)
    expect(Object.keys(next.heroItems)).toHaveLength(0)
    expect(Object.keys(next.heroAugmentItems)).toHaveLength(0)
    expect(Object.keys(next.heroSpells)).toHaveLength(0)
  })

  it('keeps the previous bundle intact when a table has a network/server error', async () => {
    const previous = service.getBundle()
    prepareMechanicsSync()
    broken.add(`${datasetPath}/hero_items.json`)
    await expect(service.checkAndSync()).rejects.toThrow('503')
    expect(service.getBundle()).toBe(previous)
  })

  it.each(['catalog', 'versions', 'mechanics'] as const)(
    'aborts %s enrichment and does not publish or cache it after entering a game',
    async (stage) => {
      const previous = service.getBundle()
      const patch = nextMinorPatch(previous.meta.patch)
      prepareMechanicsSync(patch)
      const prefs = { ...DEFAULT_USER_PREFERENCES, enableCnStatsOverlay: false }
      let blocked = false
      service.configureCnStats({
        directory: paths.userData,
        preferences: () => prefs,
        canSync: () => !blocked,
        development: false,
        onUpdated: vi.fn(),
        log: vi.fn()
      })
      const versionsUrl = 'https://ddragon.leagueoflegends.com/api/versions.json'
      responses[versionsUrl] = [`${patch}.1`]
      const signals: Array<AbortSignal | null | undefined> = []
      const releases: Array<() => void> = []
      const fetcher = vi.mocked(fetch)
      const implementation = fetcher.getMockImplementation()!
      fetcher.mockImplementation((input, init) => {
        const url = String(input)
        const targeted =
          stage === 'catalog'
            ? url.includes('kiwi_augments.json')
            : stage === 'versions'
              ? url === versionsUrl
              : url.includes('/data/zh_CN/')
        if (!targeted) return implementation(input, init)
        signals.push(init?.signal)
        return new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
          releases.push(() =>
            resolve(
              new Response(
                JSON.stringify(
                  stage === 'versions' ? [`${patch}.1`] : stage === 'catalog' ? [] : { data: {} }
                )
              )
            )
          )
        })
      })
      const outcome = service.checkAndSync().then(
        () => false,
        () => true
      )
      await vi.waitFor(() => expect(signals).toHaveLength(stage === 'mechanics' ? 2 : 1))
      blocked = true
      service.suspendCnStats()
      const callsAtSuspend = fetcher.mock.calls.length
      const aborted = signals.every((signal) => signal?.aborted)
      for (const release of releases) release()
      const rejected = await outcome
      expect(aborted).toBe(true)
      expect(rejected).toBe(true)
      expect(fetcher).toHaveBeenCalledTimes(callsAtSuspend)
      expect(service.getBundle()).toBe(previous)
      await expect(
        readFile(join(paths.userData, 'cached-seed-bundle-v2.json'))
      ).rejects.toMatchObject({ code: 'ENOENT' })
      expect(service.getBackgroundSyncSignal().aborted).toBe(true)
      blocked = false
      fetcher.mockImplementation(implementation)
      expect((await service.checkAndSync()).updated).toBe(true)
      expect(service.getBackgroundSyncSignal().aborted).toBe(false)
    }
  )

  it.each(['high', 'old-patch', 'old-sequence', 'other-mode'] as const)(
    'discards an obsolete %s cache and repairs it with the bundled default dataset',
    async (kind) => {
      const bundled = structuredClone(service.getBundle())
      const cached = structuredClone(bundled)
      if (kind === 'high') {
        cached.meta.activeBand = 'high'
        cached.meta.seq += 100
      }
      if (kind === 'old-patch') cached.meta.patch = '1.0'
      if (kind === 'old-sequence') cached.meta.seq -= 1
      if (kind === 'other-mode') {
        cached.meta.mode = 'event'
        cached.meta.seq += 100
      }
      const cachedPath = join(paths.userData, 'cached-seed-bundle-v2.json')
      await writeFile(cachedPath, JSON.stringify(cached))
      const restoredService = new DataSyncService()
      const restored = await restoredService.init()
      expect(restored.meta).toMatchObject({
        patch: bundled.meta.patch,
        seq: bundled.meta.seq,
        mode: bundled.meta.mode,
        fromSource: 'bundled'
      })
      expect(restored.meta.activeBand).not.toBe('high')
      await restoredService['opQueue']
      const persisted = JSON.parse(await readFile(cachedPath, 'utf-8'))
      expect(persisted.meta).toMatchObject({
        patch: bundled.meta.patch,
        seq: bundled.meta.seq,
        mode: bundled.meta.mode
      })
      expect(persisted.meta.activeBand).not.toBe('high')
    }
  )

  it.each([undefined, 'all'] as const)(
    'retains a newer default cache with activeBand=%s',
    async (activeBand) => {
      const cached = structuredClone(service.getBundle())
      cached.meta.activeBand = activeBand
      cached.meta.seq += 1
      await writeFile(join(paths.userData, 'cached-seed-bundle-v2.json'), JSON.stringify(cached))
      const restored = await new DataSyncService().init()
      expect(restored.meta).toMatchObject({ seq: cached.meta.seq, fromSource: 'cache' })
    }
  )
})

function prepareMechanicsSync(patch = service.getMeta().patch): void {
  const meta = service.getMeta()
  meta.availableDatasets![0].patch = patch
  responses['latest.json'] = {
    patch,
    mode: 'normal',
    seq: meta.seq + 1,
    matches: 12345,
    snapshot_at: meta.snapshotAt,
    path: datasetPath,
    bands: true
  }
  for (const [prefix, items, games] of [
    [datasetPath, ['3031', '6676', '3036'], 200],
    [`${datasetPath}/bands/high`, ['3031', '3032', '6675'], 100]
  ] as const) {
    responses[`${prefix}/core_builds.json`] = { '222': [{ items, games, wins: games / 2 }] }
  }
}

function nextMinorPatch(patch: string): string {
  const [major, minor] = patch.split('.').map(Number)
  return `${major}.${minor + 1}`
}

describe('Batch 1A mechanics survive remote materialization and caching', () => {
  it('preserves recipes and rebuilds same-patch paths through sync and restart', async () => {
    const previous = service.getBundle()
    prepareMechanicsSync()
    expect((await service.checkAndSync()).updated).toBe(true)
    const synced = service.getBundle()
    expect(synced.itemRecipes).toEqual(previous.itemRecipes)
    expect(
      synced.heroBuildPaths?.['222'].find((path) => !path.id.endsWith('-derived'))
    ).toMatchObject({ coreItems: ['3031', '6676', '3036'], games: 200 })
    const restored = await new DataSyncService().init()
    expect(restored.meta.fromSource).toBe('cache')
    expect(restored.itemRecipes).toEqual(synced.itemRecipes)
    expect(restored.heroBuildPaths).toEqual(synced.heroBuildPaths)
  })

  it('builds cross-patch mechanics from new heroes/builds and persists supplemented recipe components without mutating ref', async () => {
    const previous = service.getBundle()
    prepareMechanicsSync(nextMinorPatch(service.getMeta().patch))
    const original = fingerprint(previous)
    const rawHeroes = responses[`${datasetPath}/heroes.json`] as Record<string, unknown>
    rawHeroes['9999'] = rawHeroes['222']
    responses[`${datasetPath}/core_builds.json`] = {
      '222': [{ items: ['3031', '6676', '3036'], games: 200, wins: 100 }],
      '9999': [{ items: ['3031', '3032', '6675'], games: 300, wins: 180 }]
    }
    const patch = nextMinorPatch(service.getMeta().patch)
    responses['https://ddragon.leagueoflegends.com/api/versions.json'] = [`${patch}.1`]
    responses[`https://ddragon.leagueoflegends.com/cdn/${patch}.1/data/zh_CN/item.json`] = {
      data: {
        '3031': {
          gold: { total: 3400, purchasable: true },
          from: ['9998'],
          stats: { FlatCritChanceMod: 0.25 }
        },
        '9998': { name: '新增散件', tags: ['Damage'], gold: { total: 400, purchasable: true } }
      }
    }
    responses[`https://ddragon.leagueoflegends.com/cdn/${patch}.1/data/zh_CN/champion.json`] = {
      data: { NewHero: { key: '9999', stats: { attackrange: 550 } } }
    }
    const tables = {
      ...previous,
      items: { ...previous.items },
      heroes: { '9999': { ...previous.heroes['222'], id: '9999' } },
      coreBuilds: {
        '9999': [
          {
            items: ['3031', '3032', '6675'],
            ordered: true,
            games: 300,
            winRate: 0.6,
            pickRate: 0.1
          }
        ]
      }
    }
    await remoteExtensions(
      previous,
      nextMinorPatch(previous.meta.patch),
      'normal',
      {
        rawHeroes: {},
        rawAugments: {},
        rawHeroAugments: {},
        rawCoreBuilds: {},
        rawHeroItems: {},
        rawHeroAugmentItems: {},
        rawHeroSpells: {}
      },
      tables
    )
    expect(fingerprint(previous)).toBe(original)
    expect(tables.items['9998']).toBeUndefined()
    expect((await service.checkAndSync()).updated).toBe(true)
    const next = service.getBundle()
    expect(fingerprint(previous)).toBe(original)
    expect(next.heroCombatProfiles?.['9999'].attackRange).toBe(550)
    expect(next.heroBuildPaths?.['9999'][0]).toMatchObject({
      coreItems: ['3031', '3032', '6675'],
      games: 300
    })
    expect(next.items['9998']).toMatchObject({ name: '新增散件', totalGold: 400 })
    expect(previous.items['9998']).toBeUndefined()
    for (const recipe of Object.values(next.itemRecipes ?? {})) {
      for (const componentId of recipe.from)
        expect(next.items[componentId], componentId).toBeDefined()
    }
    expect((await new DataSyncService().init()).items['9998']).toEqual(next.items['9998'])
  })

  it.each(['versions', 'missing-version', 'item', 'champion', 'network', 'empty-payload'] as const)(
    'preserves compatible mechanics and fresh paths after Data Dragon %s failure',
    async (failure) => {
      const previous = service.getBundle()
      prepareMechanicsSync(nextMinorPatch(service.getMeta().patch))
      const original = fingerprint(previous)
      const versionsUrl = 'https://ddragon.leagueoflegends.com/api/versions.json'
      const patch = nextMinorPatch(service.getMeta().patch)
      responses[versionsUrl] =
        failure === 'missing-version' ? [service.getMeta().patch + '.1'] : [`${patch}.1`]
      responses[`https://ddragon.leagueoflegends.com/cdn/${patch}.1/data/zh_CN/item.json`] = {
        data: {}
      }
      responses[`https://ddragon.leagueoflegends.com/cdn/${patch}.1/data/zh_CN/champion.json`] = {
        data: {}
      }
      if (failure === 'versions') broken.add(versionsUrl)
      if (failure === 'item' || failure === 'champion') {
        broken.add(`https://ddragon.leagueoflegends.com/cdn/${patch}.1/data/zh_CN/${failure}.json`)
      }
      if (failure === 'network') {
        const fetchMock = vi.mocked(fetch)
        const implementation = fetchMock.getMockImplementation()!
        fetchMock.mockImplementation((input, init) => {
          if (String(input).includes('ddragon.leagueoflegends.com'))
            return Promise.reject(new Error('offline'))
          return implementation(input, init)
        })
      }
      expect((await service.checkAndSync()).updated).toBe(true)
      const next = service.getBundle()
      expect(fingerprint(previous)).toBe(original)
      expect(Object.keys(next.itemRecipes ?? {}).length).toBeGreaterThan(0)
      expect(Object.keys(next.itemConstraints ?? {}).length).toBeGreaterThan(0)
      expect(next.heroCombatProfiles?.['222']).toEqual(previous.heroCombatProfiles?.['222'])
      expect(next.augmentEffects?.['1001']).toEqual(previous.augmentEffects?.['1001'])
      expect(Object.keys(next.augmentEffects ?? {}).every((id) => Boolean(next.augments[id]))).toBe(
        true
      )
      expect(next.heroBuildPaths?.['222'][0]).toMatchObject({
        coreItems: ['3031', '6676', '3036'],
        games: 200
      })
      expect((await new DataSyncService().init()).heroBuildPaths).toEqual(next.heroBuildPaths)
    }
  )

  it('drops incompatible cached mechanics without changing either the reference or candidate catalog', async () => {
    const previous = service.getBundle()
    const ref = {
      ...previous,
      augmentEffects: {
        '1001': previous.augmentEffects!['1001'],
        '1002': { requiredItems: ['3089'] },
        '1004': previous.augmentEffects!['1004']
      }
    }
    const keptItems = new Set([
      '3031',
      '6676',
      '3036',
      '3004',
      ...previous.itemRecipes!['3031'].from
    ])
    const tables = {
      ...previous,
      items: Object.fromEntries(Object.entries(previous.items).filter(([id]) => keptItems.has(id))),
      heroes: { '81': previous.heroes['81'] },
      augments: { '1001': previous.augments['1001'], '1002': previous.augments['1002'] },
      coreBuilds: {
        '81': [
          {
            items: ['3031', '6676', '3036'],
            ordered: true,
            games: 200,
            winRate: 0.5,
            pickRate: 0.1
          }
        ]
      },
      heroItems: {},
      heroAugmentItems: {}
    }
    const originalRef = fingerprint(ref)
    const originalTables = fingerprint(tables)
    const next = await remoteExtensions(
      ref,
      nextMinorPatch(ref.meta.patch),
      'normal',
      {
        rawHeroes: {},
        rawAugments: {},
        rawHeroAugments: {},
        rawCoreBuilds: {},
        rawHeroItems: {},
        rawHeroAugmentItems: {},
        rawHeroSpells: {}
      },
      tables
    )
    expect(fingerprint(ref)).toBe(originalRef)
    expect(fingerprint(tables)).toBe(originalTables)
    expect(next.itemConstraints?.['3004'].evolvesInto).toEqual([])
    expect(Object.keys(next.itemConstraints ?? {}).every((id) => keptItems.has(id))).toBe(true)
    expect(next.itemRecipes?.['3031']).toEqual(previous.itemRecipes!['3031'])
    for (const [id, recipe] of Object.entries(next.itemRecipes ?? {})) {
      expect(keptItems.has(id)).toBe(true)
      expect(recipe.from.every((component) => keptItems.has(component))).toBe(true)
    }
    expect(Object.keys(next.heroCombatProfiles ?? {})).toEqual(['81'])
    expect(Object.keys(next.augmentEffects ?? {})).toEqual(['1001'])
    expect(Object.keys(next.heroBuildPaths ?? {})).toEqual(['81'])
    expect(next.heroBuildPaths?.['81'][0]).toMatchObject({
      coreItems: ['3031', '6676', '3036'],
      games: 200
    })
  })
})
