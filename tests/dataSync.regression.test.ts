import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd(), getPath: () => paths.userData }
}))
import { DataSyncService } from '../src/main/data/syncService'

const datasetPath = 'patches/regression/normal'
let service: DataSyncService
let responses: Record<string, unknown>
let missing: Set<string>
let broken: Set<string>

beforeEach(async () => {
  paths.userData = await mkdtemp(join(tmpdir(), 'hexbuddy-sync-test-'))
  service = new DataSyncService()
  const initial = await service.init()
  initial.meta.availableDatasets = [{
    id: 'regression-normal', patch: 'regression', mode: 'normal', modeLabel: '常规',
    path: datasetPath, bandsAvailable: true, activeBand: 'all', matchesValid: 12345
  }]
  const rawHero = { name: '测试英雄', title: '测试', games: 2000, wins: 1200, win_rate: 0.6, pick_rate: 0.1, rank: 1 }
  responses = {
    'latest.json': {},
    [`${datasetPath}/meta.json`]: { excluded_augments: { '1337': 'replaced' }, components: { core: { reused_from: { patch: '16.22' } } } },
    [`${datasetPath}/augments.json`]: { '1001': { name: '泰坦的坚决', rarity: 'gold' } }
  }
  for (const [prefix, n] of [[datasetPath, 200], [`${datasetPath}/bands/high`, 100]] as const) {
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
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const relPath = new URL(url).pathname.split('/aramhex-data@main/')[1]
    if (broken.has(relPath)) return new Response('', { status: 503 })
    if (missing.has(relPath) || !(relPath in responses)) return new Response('', { status: 404 })
    return new Response(JSON.stringify(responses[relPath]), { status: 200 })
  }))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(paths.userData, { recursive: true, force: true })
})

describe('BUG-005 consistent dataset switching', () => {
  it.each([{}, { meta: { seq: 999999 } }, { meta: { seq: 999999 }, heroes: null }])(
    'BUG-012 falls back to bundled data for structurally invalid cached JSON (%j)', async (invalid) => {
      await writeFile(join(paths.userData, 'cached-seed-bundle-v2.json'), JSON.stringify(invalid))
      const restored = await new DataSyncService().init()
      expect(restored.meta.fromSource).toBe('bundled')
      expect(Object.keys(restored.heroes).length).toBeGreaterThan(0)
    }
  )
  it.each([['all', 200], ['high', 100]] as const)(
    'switches every recommendation table to the selected %s cohort', async (band, n) => {
      const result = await service.switchDataset(datasetPath, band)
      expect(result.ok).toBe(true)
      const next = service.getBundle()
      expect(next.meta.patch).toBe('regression')
      expect(next.excludedAugmentIds).toEqual(['1337'])
      expect(next.componentSources?.core).toContain('16.22')
      expect(next.heroAugmentStages).toBeUndefined()
      if (band === 'high') expect(next.heroAugmentsAll?.['222']).toEqual([['1001', 200, 100, 0]])
      expect(next.meta.activeBand).toBe(band)
      expect(Object.keys(next.heroes)).toEqual(['222'])
      expect(next.heroAugments['222']).toEqual([['1001', n, n / 2, 0]])
      expect(next.coreBuilds['222'][0].games).toBe(n)
      expect(Object.keys(next.heroItems)).toHaveLength(1)
      expect(next.heroItems['222']).toEqual([['3031', n, n / 2]])
      expect(Object.keys(next.heroAugmentItems)).toHaveLength(1)
      expect(next.heroAugmentItems['222']).toEqual({ '1001': [['3031', '无尽之刃', n, n / 2]] })
      expect(Object.keys(next.heroSpells)).toHaveLength(1)
      expect(next.heroSpells['222']).toEqual([['4_32', n, n / 2]])
    }
  )

  it('clears unavailable cohort tables and explicitly reports missing data instead of reusing all-player stats', async () => {
    const files = ['core_builds.json', 'hero_items.json', 'hero_augment_items.json', 'hero_spells.json']
    for (const file of files) missing.add(`${datasetPath}/bands/high/${file}`)
    const result = await service.switchDataset(datasetPath, 'high')
    const next = service.getBundle()
    expect(Object.keys(next.coreBuilds)).toHaveLength(0)
    expect(Object.keys(next.heroItems)).toHaveLength(0)
    expect(Object.keys(next.heroAugmentItems)).toHaveLength(0)
    expect(Object.keys(next.heroSpells)).toHaveLength(0)
    expect(result.message).toContain('缺少')
  })

  it('keeps the previous bundle intact when a table has a network/server error', async () => {
    const previous = service.getBundle()
    broken.add(`${datasetPath}/bands/high/hero_items.json`)
    const error: unknown = await service.switchDataset(datasetPath, 'high').then(() => null, err => err)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('503')
    expect(service.getBundle()).toBe(previous)
  })
})
