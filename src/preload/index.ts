import type { ItemRecipe } from '../shared/seedExtensions'
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type { CnStatsFlushResult, CnStatsStatus } from '@shared/cnStatsTypes'
import type { UsageTelemetryUiEvent } from '@shared/usageTelemetry'
import type {
  DiagnosticReportActionResult,
  DiagnosticReportPreview,
  DiagnosticReportStatus
} from '@shared/diagnosticReports'
import type {
  AppSettings,
  AppUpdateState,
  AugmentMeta,
  BenchSnipeTargetKind,
  ChampSelectHudDiagnostics,
  AugmentOfferSlotIndex,
  AugmentReverseDetail,
  BenchSuggestion,
  CacheStatsInfo,
  DatasetMetadata,
  DiagnosticSummary,
  ExperimentalWriteActionResult,
  GameLiveState,
  HudCaptureMaskRect,
  HeroDetailGuide,
  HeroMeta,
  HeroSynergySimulationResult,
  ItemMeta,
  OcrRecognizeResult,
  ShortcutStatusMap,
  SubsetCardCandidate,
  TacticalAdvice,
  UserPreferences,
  WindowBoundsRect
} from '@shared/types'

export interface HexBuddyApi {
  getDiagnosticReportStatus: () => Promise<DiagnosticReportStatus>
  previewDiagnosticReport: (description: string) => Promise<DiagnosticReportPreview>
  submitDiagnosticReport: (payload: {
    reportId: string
    consent: true
  }) => Promise<DiagnosticReportActionResult>
  flushDiagnosticReports: () => Promise<DiagnosticReportActionResult>
  clearDiagnosticReports: () => Promise<DiagnosticReportActionResult>
  flushCnStats: () => Promise<CnStatsFlushResult>
  getCnStatsStatus: () => Promise<CnStatsStatus>
  clearCnStatsContribution: () => Promise<CnStatsStatus>
  getBootstrap: () => Promise<{
    meta: DatasetMetadata
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    itemRecipes?: Record<string, ItemRecipe>
    gameState: GameLiveState
    settings: AppSettings
    prefs: UserPreferences
    shortcutStatus: ShortcutStatusMap
    updateState: AppUpdateState
  }>
  getHudBootstrap: () => Promise<{
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    gameState: GameLiveState
    prefs: UserPreferences
  }>
  releaseRendererCache: () => void
  getHeroGuide: (heroId: string) => Promise<HeroDetailGuide | null>
  simulateHeroSynergy?: (
    heroId: string,
    pickedAugmentIds: string[],
    rarityFilter?: 'all' | 'prismatic' | 'gold' | 'silver'
  ) => Promise<HeroSynergySimulationResult | null>
  getAugmentReverse: (augmentId: string) => Promise<AugmentReverseDetail | null>
  getBenchSuggestions: (
    myHeroId: string | null,
    allyIds: string[],
    benchIds: string[]
  ) => Promise<BenchSuggestion[]>
  getSubsetCardComparison: (
    allyIds: string[],
    subsetIds: string[]
  ) => Promise<SubsetCardCandidate[]>
  applyRecommendedSpells: () => Promise<ExperimentalWriteActionResult>
  syncHeroItemSets: () => Promise<ExperimentalWriteActionResult>
  clearHeroItemSets: () => Promise<ExperimentalWriteActionResult>
  manualBenchSwap: (heroId: string) => Promise<ExperimentalWriteActionResult>
  startBenchSnipe: (
    heroId: string,
    targetKind: BenchSnipeTargetKind
  ) => Promise<ExperimentalWriteActionResult>
  cancelBenchSnipe: () => Promise<ExperimentalWriteActionResult>
  skipAutoAccept: () => Promise<ExperimentalWriteActionResult>
  cancelAutoPlayAgain: () => Promise<ExperimentalWriteActionResult>
  syncNow: (force?: boolean) => Promise<{
    updated: boolean
    meta: DatasetMetadata
    message: string
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    itemRecipes?: Record<string, ItemRecipe>
  }>
  setSimulator: (
    scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy'
  ) => Promise<GameLiveState>
  confirmLiveAugmentPick: (id: string, offerId: string) => Promise<GameLiveState>
  removeLiveAugmentPick: (id: string) => Promise<GameLiveState>
  calibrateTransmutedAugment?: (fromId: string, toId: string) => Promise<GameLiveState>
  undoRemovedLiveAugment: (token: string) => Promise<GameLiveState>
  skipLiveAugmentConfirmation: (offerId: string) => Promise<GameLiveState>
  confirmCurrentMayhemMode: () => Promise<GameLiveState>
  refreshChampSelectHud: () => Promise<GameLiveState>
  reportChampSelectHudDiagnostics: (diagnostics: ChampSelectHudDiagnostics) => void
  setArchetype: (archetypeId: string | null) => Promise<GameLiveState>
  pickSimulatorAugment: (augmentId: string, offerId: string) => Promise<GameLiveState>
  rerollSimSlot: (slotIndex: AugmentOfferSlotIndex) => Promise<GameLiveState>
  updateSimulatorState: (payload: {
    pickedAugmentIds?: string[]
    candidateAugmentIds?: string[]
    myHeroId?: string | null
    benchHeroIds?: string[]
    subsetHeroIds?: string[]
    waitingBenchHeroIds?: string[]
    teammateHeroIds?: string[]
  }) => Promise<GameLiveState>
  captureScreenOcr: () => Promise<OcrRecognizeResult>
  recognizeImageOcr: (imageDataUrl: string) => Promise<OcrRecognizeResult>
  getTacticalAdvice: (selectedHeroId: string | null) => Promise<TacticalAdvice>
  saveSettings: (next: Partial<AppSettings>) => Promise<AppSettings>
  savePrefs: (next: Partial<UserPreferences>) => Promise<UserPreferences>
  getShortcutStatus: () => Promise<ShortcutStatusMap>
  setShortcutRecording: (paused: boolean, token?: string) => Promise<void>
  resetAllToDefaults: () => Promise<{
    message: string
    settings: AppSettings
    prefs: UserPreferences
    shortcutStatus: ShortcutStatusMap
  }>
  exportConfigFile: () => Promise<{ ok: boolean; message: string }>
  importConfigFile: () => Promise<{
    ok: boolean
    message: string
    settings?: AppSettings
    prefs?: UserPreferences
    shortcutStatus?: ShortcutStatusMap
  }>
  getCacheStats: () => Promise<CacheStatsInfo>
  clearLocalCache: () => Promise<{
    ok: boolean
    message: string
    stats: CacheStatsInfo
    meta: DatasetMetadata
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    itemRecipes?: Record<string, ItemRecipe>
  }>
  toggleMiniOverlay: (forceShow?: boolean) => Promise<boolean>
  showMainWindow: () => Promise<void>
  minimizeMain: () => Promise<void>
  toggleMaximizeMain: () => Promise<boolean>
  closeMain: () => Promise<void>
  setHudInteractive: (interactive: boolean) => Promise<void>
  setHudInteractiveRects: (rects: WindowBoundsRect[]) => void
  setHudCaptureMaskRects: (rects: HudCaptureMaskRect[]) => void
  setHudDrawerOpen: (open: boolean) => void
  setHudDragActive: (active: boolean) => void
  dragCompactHud: (payload: {
    phase: 'start' | 'move' | 'end' | 'cancel'
    dx: number
    dy: number
  }) => void
  openExternal: (url: string) => Promise<void>
  copyText: (text: string) => Promise<void>
  recordUiTelemetry?: (event: UsageTelemetryUiEvent) => void
  getDiagnostics: () => Promise<DiagnosticSummary>
  exportDiagnostics: () => Promise<{ ok: boolean; message: string }>
  openLogDir: () => Promise<void>
  getUpdateState: () => Promise<AppUpdateState>
  checkForUpdates: () => Promise<AppUpdateState>
  downloadUpdate: () => Promise<AppUpdateState>
  installUpdate: () => Promise<{ ok: boolean; message?: string }>
  onGameStateUpdated: (cb: (state: GameLiveState) => void) => () => void
  onCatalogUpdated: (
    cb: (payload: {
      meta: DatasetMetadata
      heroes: Record<string, HeroMeta>
      augments: Record<string, AugmentMeta>
      items: Record<string, ItemMeta>
      itemRecipes?: Record<string, ItemRecipe>
    }) => void
  ) => () => void
  onPrefsUpdated: (cb: (prefs: UserPreferences) => void) => () => void
  onSettingsUpdated: (cb: (settings: AppSettings) => void) => () => void
  onUpdateStateChanged: (cb: (state: AppUpdateState) => void) => () => void
  onWindowMaximizedChanged: (cb: (maximized: boolean) => void) => () => void
  onDiagnosticsReadinessChanged: (cb: () => void) => () => void
  onFocusLiveHero?: (cb: () => void) => () => void
}

const api: HexBuddyApi = {
  getDiagnosticReportStatus: () => ipcRenderer.invoke('diagnostics:get-status'),
  previewDiagnosticReport: (description) => ipcRenderer.invoke('diagnostics:preview', description),
  submitDiagnosticReport: (payload) => ipcRenderer.invoke('diagnostics:submit', payload),
  flushDiagnosticReports: () => ipcRenderer.invoke('diagnostics:flush'),
  clearDiagnosticReports: () => ipcRenderer.invoke('diagnostics:clear'),
  flushCnStats: () => ipcRenderer.invoke('cn-stats:flush-now'),
  getCnStatsStatus: () => ipcRenderer.invoke('cn-stats:get-status'),
  clearCnStatsContribution: () => ipcRenderer.invoke('cn-stats:clear'),
  getBootstrap: () => ipcRenderer.invoke('data:get-bootstrap'),
  getHudBootstrap: () => ipcRenderer.invoke('data:get-hud-bootstrap'),
  releaseRendererCache: () => {
    try {
      webFrame.clearCache()
    } catch {
      // ignore
    }
  },
  getHeroGuide: (heroId) => ipcRenderer.invoke('data:get-hero-guide', heroId),
  simulateHeroSynergy: (heroId, pickedAugmentIds, rarityFilter = 'all') =>
    ipcRenderer.invoke('data:simulate-hero-synergy', heroId, pickedAugmentIds, rarityFilter),
  getAugmentReverse: (augmentId) => ipcRenderer.invoke('data:get-augment-reverse', augmentId),
  getBenchSuggestions: (myHeroId, allyIds, benchIds) =>
    ipcRenderer.invoke('data:get-bench-suggestions', myHeroId, allyIds, benchIds),
  getSubsetCardComparison: (allyIds, subsetIds) =>
    ipcRenderer.invoke('data:get-subset-card-comparison', allyIds, subsetIds),
  applyRecommendedSpells: () => ipcRenderer.invoke('exp:apply-recommended-spells'),
  syncHeroItemSets: () => ipcRenderer.invoke('exp:sync-item-sets'),
  clearHeroItemSets: () => ipcRenderer.invoke('exp:clear-item-sets'),
  manualBenchSwap: (heroId) => ipcRenderer.invoke('exp:manual-bench-swap', heroId),
  startBenchSnipe: (heroId, targetKind) =>
    ipcRenderer.invoke('exp:start-bench-snipe', heroId, targetKind),
  cancelBenchSnipe: () => ipcRenderer.invoke('exp:cancel-bench-snipe'),
  skipAutoAccept: () => ipcRenderer.invoke('exp:skip-auto-accept'),
  cancelAutoPlayAgain: () => ipcRenderer.invoke('exp:cancel-auto-play-again'),
  syncNow: (force) => ipcRenderer.invoke('data:sync-now', force),
  setSimulator: (scene) => ipcRenderer.invoke('game:set-simulator', scene),
  confirmLiveAugmentPick: (id, offerId) =>
    ipcRenderer.invoke('game:confirm-live-augment', id, offerId),
  removeLiveAugmentPick: (id) => ipcRenderer.invoke('game:remove-live-augment', id),
  calibrateTransmutedAugment: (fromId, toId) =>
    ipcRenderer.invoke('game:calibrate-transmuted-augment', fromId, toId),
  undoRemovedLiveAugment: (token) => ipcRenderer.invoke('game:undo-removed-augment', token),
  skipLiveAugmentConfirmation: (offerId) =>
    ipcRenderer.invoke('game:skip-live-confirmation', offerId),
  confirmCurrentMayhemMode: () => ipcRenderer.invoke('game:confirm-mayhem-mode'),
  refreshChampSelectHud: () => ipcRenderer.invoke('game:refresh-champ-select'),
  reportChampSelectHudDiagnostics: (diagnostics) =>
    ipcRenderer.send('game:champ-select-hud-diagnostics', diagnostics),
  setArchetype: (archetypeId) => ipcRenderer.invoke('game:set-archetype', archetypeId),
  pickSimulatorAugment: (augmentId, offerId) =>
    ipcRenderer.invoke('game:pick-simulator-augment', augmentId, offerId),
  rerollSimSlot: (slotIndex) => ipcRenderer.invoke('game:reroll-sim-slot', slotIndex),
  updateSimulatorState: (payload) => ipcRenderer.invoke('game:update-simulator', payload),
  captureScreenOcr: () => ipcRenderer.invoke('ocr:capture-screen'),
  recognizeImageOcr: (imageDataUrl) => ipcRenderer.invoke('ocr:recognize-image', imageDataUrl),
  getTacticalAdvice: (selectedHeroId) =>
    ipcRenderer.invoke('game:get-tactical-advice', selectedHeroId),
  saveSettings: (next) => ipcRenderer.invoke('settings:save', next),
  savePrefs: (next) => ipcRenderer.invoke('prefs:save', next),
  getShortcutStatus: () => ipcRenderer.invoke('shortcuts:get-status'),
  setShortcutRecording: (paused, token) =>
    ipcRenderer.invoke('shortcuts:set-recording', paused, token),
  resetAllToDefaults: () => ipcRenderer.invoke('prefs:reset-defaults'),
  exportConfigFile: () => ipcRenderer.invoke('prefs:export-config'),
  importConfigFile: () => ipcRenderer.invoke('prefs:import-config'),
  getCacheStats: () => ipcRenderer.invoke('system:get-cache-stats'),
  clearLocalCache: () => ipcRenderer.invoke('system:clear-cache'),
  toggleMiniOverlay: (forceShow) => ipcRenderer.invoke('window:toggle-mini', forceShow),
  showMainWindow: () => ipcRenderer.invoke('window:show-main'),
  minimizeMain: () => ipcRenderer.invoke('window:minimize-main'),
  toggleMaximizeMain: () => ipcRenderer.invoke('window:toggle-maximize-main'),
  closeMain: () => ipcRenderer.invoke('window:close-main'),
  setHudInteractive: (interactive) => ipcRenderer.invoke('window:set-hud-interactive', interactive),
  setHudInteractiveRects: (rects) => ipcRenderer.send('window:set-hud-interactive-rects', rects),
  setHudCaptureMaskRects: (rects) => ipcRenderer.send('window:set-hud-capture-mask-rects', rects),
  setHudDrawerOpen: (open) => ipcRenderer.send('hud:set-drawer-open', open),
  setHudDragActive: (active) => ipcRenderer.send('hud:set-drag-active', active),
  dragCompactHud: (payload) => ipcRenderer.send('hud:drag-compact-bar', payload),
  openExternal: (url) => ipcRenderer.invoke('window:open-external', url),
  copyText: (text) => ipcRenderer.invoke('system:copy-text', text),
  recordUiTelemetry: (event) => ipcRenderer.send('telemetry:ui-event', event),
  getDiagnostics: () => ipcRenderer.invoke('system:get-diagnostics'),
  exportDiagnostics: () => ipcRenderer.invoke('system:export-diagnostics'),
  openLogDir: () => ipcRenderer.invoke('system:open-log-dir'),
  getUpdateState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onGameStateUpdated: (cb) => {
    const handler = (_: unknown, state: GameLiveState): void => cb(state)
    ipcRenderer.on('game:state-updated', handler)
    return () => ipcRenderer.removeListener('game:state-updated', handler)
  },
  onFocusLiveHero: (cb) => {
    const handler = (): void => cb()
    ipcRenderer.on('main:focus-live-hero', handler)
    return () => ipcRenderer.removeListener('main:focus-live-hero', handler)
  },
  onCatalogUpdated: (cb) => {
    const handler = (
      _: unknown,
      payload: {
        meta: DatasetMetadata
        heroes: Record<string, HeroMeta>
        augments: Record<string, AugmentMeta>
        items: Record<string, ItemMeta>
        itemRecipes?: Record<string, ItemRecipe>
      }
    ): void => cb(payload)
    ipcRenderer.on('data:catalog-updated', handler)
    return () => ipcRenderer.removeListener('data:catalog-updated', handler)
  },
  onPrefsUpdated: (cb) => {
    const handler = (_: unknown, prefs: UserPreferences): void => cb(prefs)
    ipcRenderer.on('prefs:updated', handler)
    return () => ipcRenderer.removeListener('prefs:updated', handler)
  },
  onSettingsUpdated: (cb) => {
    const handler = (_: unknown, settings: AppSettings): void => cb(settings)
    ipcRenderer.on('settings:updated', handler)
    return () => ipcRenderer.removeListener('settings:updated', handler)
  },
  onUpdateStateChanged: (cb) => {
    const handler = (_: unknown, st: AppUpdateState): void => cb(st)
    ipcRenderer.on('updater:state-updated', handler)
    return () => ipcRenderer.removeListener('updater:state-updated', handler)
  },
  onWindowMaximizedChanged: (cb) => {
    const handler = (_: unknown, maximized: boolean): void => cb(maximized)
    ipcRenderer.on('window:maximized-changed', handler)
    return () => ipcRenderer.removeListener('window:maximized-changed', handler)
  },
  onDiagnosticsReadinessChanged: (cb) => {
    const handler = (): void => cb()
    ipcRenderer.on('diagnostics:readiness-changed', handler)
    return () => ipcRenderer.removeListener('diagnostics:readiness-changed', handler)
  }
}

contextBridge.exposeInMainWorld('hexbuddy', api)
