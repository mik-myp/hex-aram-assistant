import type { DependencyList, EffectCallback } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppSettings,
  AppUpdateState,
  DatasetMetadata,
  GameLiveState,
  HeroDetailGuide,
  ShortcutStatusMap,
  UserPreferences
} from '../src/shared/types'
import type { HexBuddyApi } from '../src/preload/index'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { deferred } from './helpers/reactTreeUtils'

type Bootstrap = Awaited<ReturnType<HexBuddyApi['getBootstrap']>>
type Catalog = Pick<Bootstrap, 'meta' | 'heroes' | 'augments' | 'items' | 'itemRecipes'>
const mocks = vi.hoisted(() => ({
  hooks: null as unknown as ReactHookHarness,
  bootstrap: vi.fn(),
  guide: vi.fn(),
  sync: vi.fn(),
  unsubscribe: vi.fn(),
  shortcut: vi.fn(),
  stateUpdate: vi.fn(),
  game: null as ((state: GameLiveState) => void) | null,
  settings: null as ((settings: AppSettings) => void) | null,
  update: null as ((state: AppUpdateState) => void) | null,
  catalog: null as ((catalog: Catalog) => void) | null,
  prefs: null as ((prefs: UserPreferences) => void) | null
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const [value, setValue] = mocks.hooks.useState(initial)
    return [
      value,
      (next: unknown) => {
        mocks.stateUpdate(next)
        setValue(next)
      }
    ]
  },
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { useWorkspaceBootstrap } from '../src/renderer/src/hooks/useWorkspaceBootstrap'

const seed = readSeedBundle()
const catalog: Catalog = {
  meta: seed.meta,
  heroes: { '14': seed.heroes['14'] },
  augments: {},
  items: {}
}
const guide = { hero: seed.heroes['14'] } as HeroDetailGuide
const shortcutStatus: ShortcutStatusMap = {
  command: { accelerator: 'Ctrl+K', registered: true },
  overlay: { accelerator: 'Alt+H', registered: true },
  ocr: { accelerator: 'Alt+S', registered: true }
}
const updateState: AppUpdateState = {
  phase: 'idle',
  currentVersion: '1.0.7',
  latestVersion: null,
  hasUpdate: false,
  isPortable: false,
  releaseNotes: '',
  publishedAt: null,
  releasePageUrl: 'https://github.com/mik-myp/hex-aram-assistant/releases',
  assetName: null,
  assetSize: 0,
  downloadPercent: 0,
  transferredBytes: 0,
  downloadedFilePath: null,
  checkedAt: null
}
function bootstrap(): Bootstrap {
  return {
    ...catalog,
    gameState: makeGameState({ lastUpdatedAt: 100 }),
    settings: DEFAULT_APP_SETTINGS,
    prefs: DEFAULT_USER_PREFERENCES,
    shortcutStatus,
    updateState
  }
}
function pendingBootstrap() {
  mocks.hooks.unmount()
  mocks.hooks = new ReactHookHarness()
  const pending = deferred<Bootstrap>()
  mocks.bootstrap.mockReturnValueOnce(pending.promise)
  workspace = mocks.hooks.render(useWorkspaceBootstrap)
  return pending
}
let workspace: ReturnType<typeof useWorkspaceBootstrap>

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.hooks = new ReactHookHarness()
  mocks.guide.mockResolvedValue(guide)
  mocks.bootstrap.mockResolvedValue(bootstrap())
  mocks.shortcut.mockResolvedValue(shortcutStatus)
  mocks.sync.mockResolvedValue({ ...catalog, updated: true, message: 'synced' })
  vi.stubGlobal('window', {
    hexbuddy: {
      getBootstrap: mocks.bootstrap,
      getHeroGuide: mocks.guide,
      syncNow: mocks.sync,
      getShortcutStatus: mocks.shortcut,
      onCatalogUpdated: (callback: (value: Catalog) => void) => {
        mocks.catalog = callback
        return mocks.unsubscribe
      },
      onPrefsUpdated: (callback: (value: UserPreferences) => void) => {
        mocks.prefs = callback
        return mocks.unsubscribe
      },
      onGameStateUpdated: (callback: (state: GameLiveState) => void) => {
        mocks.game = callback
        return mocks.unsubscribe
      },
      onSettingsUpdated: (callback: (settings: AppSettings) => void) => {
        mocks.settings = callback
        return mocks.unsubscribe
      },
      onUpdateStateChanged: (callback: (state: AppUpdateState) => void) => {
        mocks.update = callback
        return mocks.unsubscribe
      }
    }
  })
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(workspace.selectedHeroId).toBe('14')
  expect(mocks.guide).toHaveBeenCalledOnce()
})
afterEach(() => {
  mocks.hooks.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('refreshes the selected guide when only patch changes with identical seq/mode/band', async () => {
  workspace.setMeta({ ...catalog.meta, patch: '99.1' } as DatasetMetadata)
  workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
  expect(mocks.guide).toHaveBeenCalledTimes(2)
  expect(mocks.guide).toHaveBeenLastCalledWith('14')
})

it.each([false, true])(
  'refreshes after toggling overlay and receiving an asynchronous same-metadata catalog (enabled=%s)',
  async (enabled) => {
    mocks.prefs!({ ...DEFAULT_USER_PREFERENCES, enableCnStatsOverlay: enabled })
    mocks.catalog!({ ...catalog, heroes: { ...catalog.heroes } })
    workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
    expect(workspace.prefs?.enableCnStatsOverlay).toBe(enabled)
    expect(mocks.guide).toHaveBeenCalledTimes(2)
  }
)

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
  mocks.guide.mockImplementationOnce(
    () =>
      new Promise<HeroDetailGuide>((resolve) => {
        resolveOld = resolve
      })
  )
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

describe('bootstrap ordering and subscription lifetime', () => {
  it.each(['catalog', 'game', 'prefs', 'settings', 'update'] as const)(
    'preserves a newer %s push while filling untouched bootstrap fields',
    async (field) => {
      const pending = pendingBootstrap()
      const expected = bootstrap()
      if (field === 'catalog') {
        const next: Catalog = {
          meta: { ...catalog.meta, seq: catalog.meta.seq + 1 },
          heroes: { '22': seed.heroes['22'] },
          augments: seed.augments,
          items: seed.items,
          itemRecipes: seed.itemRecipes
        }
        mocks.catalog!(next)
        Object.assign(expected, next)
      } else if (field === 'game') {
        expected.gameState = makeGameState({ lastUpdatedAt: 200, currentLevel: 11 })
        mocks.game!(expected.gameState)
      } else if (field === 'prefs') {
        expected.prefs = { ...DEFAULT_USER_PREFERENCES, hudScale: 1.3 }
        mocks.prefs!(expected.prefs)
      } else if (field === 'settings') {
        expected.settings = { ...DEFAULT_APP_SETTINGS, shortcutOcr: 'Alt+O' }
        expected.shortcutStatus = {
          ...shortcutStatus,
          ocr: { accelerator: 'Alt+O', registered: false }
        }
        mocks.shortcut.mockResolvedValueOnce(expected.shortcutStatus)
        mocks.settings!(expected.settings)
        await mocks.hooks.flush(useWorkspaceBootstrap)
      } else {
        expected.updateState = { ...updateState, phase: 'downloading', downloadPercent: 40 }
        mocks.update!(expected.updateState)
      }
      pending.resolve(bootstrap())
      workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
      expect({
        meta: workspace.meta,
        heroes: workspace.heroes,
        augments: workspace.augments,
        items: workspace.items,
        itemRecipes: workspace.itemRecipes,
        gameState: workspace.gameState,
        prefs: workspace.prefs,
        settings: workspace.settings,
        shortcutStatus: workspace.shortcutStatus,
        updateState: workspace.updateState
      }).toEqual({ ...expected, itemRecipes: expected.itemRecipes ?? {} })
      expect(workspace.selectedHeroId).toBe(field === 'catalog' ? '22' : '14')
    }
  )

  it('does not seed obsolete shortcut status while a settings-triggered refresh is pending', async () => {
    const pending = pendingBootstrap()
    const status = deferred<ShortcutStatusMap>()
    mocks.shortcut.mockReturnValueOnce(status.promise)
    mocks.settings!({ ...DEFAULT_APP_SETTINGS, shortcutOcr: 'Alt+O' })
    pending.resolve(bootstrap())
    workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
    expect(workspace.shortcutStatus).toBeNull()
    const latest = { ...shortcutStatus, ocr: { accelerator: 'Alt+O', registered: true } }
    status.resolve(latest)
    workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
    expect(workspace.shortcutStatus).toEqual(latest)
  })

  it('ignores a shortcut response superseded by a newer settings notification', async () => {
    const status = deferred<ShortcutStatusMap>()
    const latest = { ...shortcutStatus, ocr: { accelerator: 'Alt+P', registered: true } }
    mocks.shortcut.mockReturnValueOnce(status.promise).mockResolvedValueOnce(latest)
    mocks.settings!({ ...DEFAULT_APP_SETTINGS, shortcutOcr: 'Alt+O' })
    mocks.settings!({ ...DEFAULT_APP_SETTINGS, shortcutOcr: 'Alt+P' })
    await mocks.hooks.flush(useWorkspaceBootstrap)
    status.resolve({ ...shortcutStatus, ocr: { accelerator: 'Alt+O', registered: true } })
    workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
    expect(workspace.shortcutStatus).toEqual(latest)
  })

  it('ignores pending bootstrap, shortcut responses and retired subscriptions after unmount', async () => {
    const pending = pendingBootstrap()
    const status = deferred<ShortcutStatusMap>()
    mocks.shortcut.mockReturnValueOnce(status.promise)
    mocks.settings!(DEFAULT_APP_SETTINGS)
    mocks.unsubscribe.mockClear()
    mocks.hooks.unmount()
    mocks.stateUpdate.mockClear()
    mocks.game!(makeGameState({ lastUpdatedAt: 200 }))
    mocks.prefs!(DEFAULT_USER_PREFERENCES)
    mocks.settings!(DEFAULT_APP_SETTINGS)
    mocks.update!(updateState)
    mocks.catalog!(catalog)
    pending.resolve(bootstrap())
    status.resolve(shortcutStatus)
    for (let turn = 0; turn < 8; turn++) await Promise.resolve()
    expect(mocks.stateUpdate).not.toHaveBeenCalled()
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(5)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('isolates effect re-setup from the previous bootstrap and shortcut requests', async () => {
    const previousBootstrap = pendingBootstrap()
    const previousStatus = deferred<ShortcutStatusMap>()
    mocks.shortcut.mockReturnValueOnce(previousStatus.promise)
    mocks.settings!({ ...DEFAULT_APP_SETTINGS, shortcutOcr: 'Alt+O' })
    mocks.hooks.unmount()
    const nextBootstrap = deferred<Bootstrap>()
    mocks.bootstrap.mockReturnValueOnce(nextBootstrap.promise)
    mocks.hooks.render(useWorkspaceBootstrap)
    nextBootstrap.resolve(bootstrap())
    workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
    expect(workspace.settings).toEqual(DEFAULT_APP_SETTINGS)
    previousBootstrap.resolve({
      ...bootstrap(),
      prefs: { ...DEFAULT_USER_PREFERENCES, hudScale: 1.3 }
    })
    previousStatus.resolve({ ...shortcutStatus, ocr: { accelerator: 'Alt+O', registered: true } })
    workspace = await mocks.hooks.flush(useWorkspaceBootstrap)
    expect(workspace.prefs).toEqual(DEFAULT_USER_PREFERENCES)
    expect(workspace.shortcutStatus).toEqual(shortcutStatus)
  })
})
