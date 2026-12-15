import type { DependencyList, EffectCallback } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DatasetMetadata, HeroDetailGuide, UserPreferences } from '../src/shared/types'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { ReactHookHarness } from './helpers/reactHookHarness'

type Catalog = Pick<ReturnType<typeof readSeedBundle>, 'meta' | 'heroes' | 'augments' | 'items'>
const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness, bootstrap: vi.fn(), guide: vi.fn(),
  sync: vi.fn(), unsubscribe: vi.fn(),
  catalog: null as ((catalog: Catalog) => void) | null, prefs: null as ((prefs: UserPreferences) => void) | null }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps) }))
import { useWorkspaceBootstrap } from '../src/renderer/src/hooks/useWorkspaceBootstrap'

const seed = readSeedBundle()
const catalog: Catalog = { meta: seed.meta, heroes: { '14': seed.heroes['14'] }, augments: {}, items: {} }
const guide = { hero: seed.heroes['14'] } as HeroDetailGuide
let workspace: ReturnType<typeof useWorkspaceBootstrap>

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.hooks = new ReactHookHarness()
  mocks.guide.mockResolvedValue(guide)
  mocks.bootstrap.mockResolvedValue({ ...catalog, gameState: makeGameState(), settings: DEFAULT_APP_SETTINGS,
    prefs: DEFAULT_USER_PREFERENCES, shortcutStatus: {}, updateState: null })
  mocks.sync.mockResolvedValue({ ...catalog, updated: true, message: 'synced' })
  vi.stubGlobal('window', { hexbuddy: {
    getBootstrap: mocks.bootstrap, getHeroGuide: mocks.guide, syncNow: mocks.sync,
    onCatalogUpdated: (callback: (value: Catalog) => void) => { mocks.catalog = callback; return mocks.unsubscribe },
    onPrefsUpdated: (callback: (value: UserPreferences) => void) => { mocks.prefs = callback; return mocks.unsubscribe },
    onGameStateUpdated: () => mocks.unsubscribe, onSettingsUpdated: () => mocks.unsubscribe,
    onUpdateStateChanged: () => mocks.unsubscribe
  } })
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(workspace.selectedHeroId).toBe('14')
  expect(mocks.guide).toHaveBeenCalledOnce()
})
afterEach(() => { mocks.hooks.unmount(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('refreshes the selected guide when only patch changes with identical seq/mode/band', async () => {
  workspace.setMeta({ ...catalog.meta, patch: '99.1' } as DatasetMetadata)
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(mocks.guide).toHaveBeenCalledTimes(2)
  expect(mocks.guide).toHaveBeenLastCalledWith('14')
})

it.each([false, true])('refreshes after toggling overlay and receiving an asynchronous same-metadata catalog (enabled=%s)', async enabled => {
  mocks.prefs!({ ...DEFAULT_USER_PREFERENCES, enableCnStatsOverlay: enabled })
  mocks.catalog!({ ...catalog, heroes: { ...catalog.heroes } })
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(workspace.prefs?.enableCnStatsOverlay).toBe(enabled)
  expect(mocks.guide).toHaveBeenCalledTimes(2)
})

it('refreshes on every catalog revision even when all metadata is unchanged', async () => {
  for (let i = 0; i < 3; i++) {
    mocks.catalog!(catalog)
    await mocks.hooks.flush(useWorkspaceBootstrap)
  }
  expect(mocks.guide).toHaveBeenCalledTimes(4)
})

it('refreshes after manual sync succeeds with unchanged metadata', async () => {
  await workspace.handleSyncNow()
  await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(mocks.guide).toHaveBeenCalledTimes(2)
})

it('keeps the guide when manual sync fails', async () => {
  mocks.sync.mockRejectedValueOnce(new Error('offline'))
  await workspace.handleSyncNow()
  await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(mocks.guide).toHaveBeenCalledOnce()
})

it('does not overwrite a refreshed guide with a late response from an older catalog', async () => {
  let resolveOld: (guide: HeroDetailGuide) => void = () => {}
  mocks.guide.mockImplementationOnce(() => new Promise<HeroDetailGuide>(resolve => { resolveOld = resolve }))
  mocks.catalog!(catalog)
  await mocks.hooks.flush(useWorkspaceBootstrap)
  const currentGuide = { ...guide, revision: 'new' }
  mocks.guide.mockResolvedValueOnce(currentGuide)
  mocks.catalog!(catalog)
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(workspace.heroGuide).toBe(currentGuide)
  resolveOld(guide)
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(workspace.heroGuide).toBe(currentGuide)
})

it('releases all subscriptions on unmount', () => {
  mocks.hooks.unmount()
  expect(mocks.unsubscribe).toHaveBeenCalledTimes(5)
})

it('refreshes the guide after clearing the cache even if fallback metadata is unchanged', async () => {
  workspace.handleCacheCleared(catalog)
  await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(mocks.guide).toHaveBeenCalledTimes(2)
})
