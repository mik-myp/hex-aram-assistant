import type { ItemRecipe } from '@shared/seedExtensions'
import React, { useEffect, useRef, useState } from 'react'
import {
  Compass,
  Database,
  FlaskConical,
  Keyboard,
  ScanEye,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react'
import { isExperimentalWriteMasterActive } from '@shared/experimentalTypes'
import type {
  AppSettings,
  AppUpdateState,
  AugmentMeta,
  CacheStatsInfo,
  DatasetMetadata,
  DiagnosticSummary,
  HeroMeta,
  ItemMeta,
  SettingsSectionId,
  ShortcutStatusMap,
  UserPreferences
} from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AboutDiagnosticsSection } from './sections/AboutDiagnosticsSection'
import { UpdateChannelSection } from './sections/UpdateChannelSection'
import { DiagnosticReportsSection } from './sections/DiagnosticReportsSection'
import { GeneralSection } from './sections/GeneralSection'
import { HotkeysOcrSection } from './sections/HotkeysOcrSection'
import { HudAppearanceSection } from './sections/HudAppearanceSection'
import { StrategyDataSection } from './sections/StrategyDataSection'
import { CnStatsPrivacySection } from './sections/CnStatsPrivacySection'
import { ExperimentalClientSection } from './sections/ExperimentalClientSection'
import { SettingsSpotlightTour } from '@/features/onboarding/SettingsSpotlightTour'

export interface SettingsCenterProps {
  settings: AppSettings
  prefs: UserPreferences
  meta: DatasetMetadata
  shortcutStatus: ShortcutStatusMap | null
  updateState: AppUpdateState | null
  syncing: boolean
  activeSection: SettingsSectionId
  focusHotkeysOcrRequest?: number
  focusDiagnosticsRequest?: number
  focusCnStats?: boolean
  startTourRequest?: number
  firstRunTour?: boolean
  onFinishFirstRunTour?: () => void
  onSelectSection: (section: SettingsSectionId) => void
  onSyncNow: () => void
  onUpdatePrefs: (patch: Partial<UserPreferences>) => Promise<boolean>
  onUpdateSettings: (next: Partial<AppSettings>) => Promise<void>
  onResetAll: () => Promise<string>
  onImportedConfig: (payload: {
    settings?: AppSettings
    prefs?: UserPreferences
    shortcutStatus?: ShortcutStatusMap
  }) => void
  onCacheCleared: (payload: {
    meta: DatasetMetadata
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    itemRecipes?: Record<string, ItemRecipe>
  }) => void
  onNotify: (msg: string) => void
}

const SECTION_NAV: Array<{
  id: SettingsSectionId
  label: string
  desc: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  {
    id: 'general',
    label: '常规与系统',
    desc: '字号、托盘休眠、自启与备份',
    icon: SlidersHorizontal
  },
  { id: 'hud', label: '原位 HUD', desc: '实时预览、显隐节奏与坐标微调', icon: ScanEye },
  { id: 'hotkeys', label: '快捷键与识屏', desc: '热键录制、自动识卡与引擎状态', icon: Keyboard },
  { id: 'data', label: '数据与隐私', desc: '攻略热更、本地缓存与国服众包', icon: Database },
  {
    id: 'experimental',
    label: '实验性交互',
    desc: '默认关闭 · 客户端写入与风险自选',
    icon: FlaskConical
  },
  { id: 'about', label: '诊断与更新', desc: '环境自检、在线升级与问题反馈', icon: ShieldCheck }
]

let consumedHotkeysOcrRequest: number | undefined
let consumedDiagnosticsRequest: number | undefined
let consumedStartTourRequest: number | undefined

export const SettingsCenter: React.FC<SettingsCenterProps> = ({
  settings,
  prefs,
  meta,
  shortcutStatus,
  updateState,
  syncing,
  activeSection,
  focusHotkeysOcrRequest,
  focusDiagnosticsRequest,
  focusCnStats,
  startTourRequest,
  firstRunTour = false,
  onFinishFirstRunTour,
  onSelectSection,
  onSyncNow,
  onUpdatePrefs,
  onUpdateSettings,
  onResetAll,
  onImportedConfig,
  onCacheCleared,
  onNotify
}) => {
  const [diag, setDiag] = useState<DiagnosticSummary | null>(null)
  const [cacheStats, setCacheStats] = useState<CacheStatsInfo | null>(null)
  const [autoSaveFlash, setAutoSaveFlash] = useState(false)
  const [tourOpen, setTourOpen] = useState(firstRunTour)
  const saveFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mainScrollRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (firstRunTour) setTourOpen(true)
  }, [firstRunTour])

  useEffect(() => {
    if (!tourOpen && !focusCnStats) {
      mainScrollRef.current?.scrollTo({ top: 0 })
    }
  }, [activeSection, tourOpen, focusCnStats])

  useEffect(() => {
    if (
      startTourRequest !== undefined &&
      startTourRequest > 0 &&
      startTourRequest !== consumedStartTourRequest
    ) {
      consumedStartTourRequest = startTourRequest
      setTourOpen(true)
    }
  }, [startTourRequest])

  useEffect(() => {
    if (activeSection === 'data' && focusCnStats) {
      const target = document.getElementById('cn-stats-privacy')
      target?.scrollIntoView({ block: 'start' })
      target?.focus({ preventScroll: true })
    }
  }, [activeSection, focusCnStats])

  useEffect(() => {
    if (
      activeSection === 'hotkeys' &&
      focusHotkeysOcrRequest !== undefined &&
      focusHotkeysOcrRequest !== consumedHotkeysOcrRequest
    ) {
      const target = document.getElementById('settings-hotkeys-ocr')
      if (target) {
        consumedHotkeysOcrRequest = focusHotkeysOcrRequest
        target.scrollIntoView({ block: 'start', behavior: 'smooth' })
        target.focus({ preventScroll: true })
      }
    }
  }, [activeSection, focusHotkeysOcrRequest])

  useEffect(() => {
    if (
      activeSection === 'about' &&
      focusDiagnosticsRequest !== undefined &&
      focusDiagnosticsRequest !== consumedDiagnosticsRequest
    ) {
      const target = document.getElementById('settings-env-diagnostics')
      if (target) {
        consumedDiagnosticsRequest = focusDiagnosticsRequest
        target.scrollIntoView({ block: 'start', behavior: 'smooth' })
        target.focus({ preventScroll: true })
      }
    }
  }, [activeSection, focusDiagnosticsRequest])

  useEffect(
    () => () => {
      if (saveFlashTimer.current) clearTimeout(saveFlashTimer.current)
    },
    []
  )

  useEffect(() => {
    let mounted = true
    window.hexbuddy
      .getDiagnostics()
      .then((d) => {
        if (mounted) setDiag(d)
      })
      .catch(() => {})
    window.hexbuddy
      .getCacheStats()
      .then((c) => {
        if (mounted) setCacheStats(c)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [activeSection, meta.seq])

  const triggerSavedIndicator = (): void => {
    if (saveFlashTimer.current) clearTimeout(saveFlashTimer.current)
    setAutoSaveFlash(true)
    saveFlashTimer.current = setTimeout(() => {
      saveFlashTimer.current = null
      setAutoSaveFlash(false)
    }, 1400)
  }

  const patchPref = async (patch: Partial<UserPreferences>): Promise<boolean> => {
    if (!(await onUpdatePrefs(patch))) {
      if (saveFlashTimer.current) clearTimeout(saveFlashTimer.current)
      saveFlashTimer.current = null
      setAutoSaveFlash(false)
      return false
    }
    triggerSavedIndicator()
    return true
  }

  const patchSettings = async (patch: Partial<AppSettings>): Promise<void> => {
    await onUpdateSettings(patch)
    triggerSavedIndicator()
  }

  const handleCloseTour = (): void => {
    setTourOpen(false)
    if (firstRunTour && onFinishFirstRunTour) {
      onFinishFirstRunTour()
    }
  }

  return (
    <div className="flex-1 flex min-h-0 bg-background">
      <aside className="w-56 lg:w-64 xl:w-68 shrink-0 border-r border-primary/18 bg-[#080e1a] flex flex-col min-h-0 p-3">
        <div className="px-2 py-2 mb-1.5 shrink-0 flex items-center justify-between gap-1.5 border-b border-white/[0.06]">
          <span className="font-runeterra text-xs font-bold text-primary tracking-wide truncate">
            助手设置中心
          </span>
          <span
            className={`text-[10px] px-2 py-0.5 rounded-md border shrink-0 transition-colors ${
              autoSaveFlash
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-white/[0.04] text-muted-foreground border-white/10'
            }`}
          >
            {autoSaveFlash ? '✓ 已自动保存' : '即改即存'}
          </span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col gap-1 pr-0.5">
          {SECTION_NAV.map((item) => {
            const Icon = item.icon
            const active = activeSection === item.id
            const showUpdateDot = item.id === 'about' && Boolean(updateState?.hasUpdate)
            return (
              <Button
                key={item.id}
                type="button"
                variant="ghost"
                data-settings-nav={item.id}
                onClick={() => onSelectSection(item.id)}
                className={`h-auto w-full shrink-0 justify-start whitespace-normal rounded-xl px-2.5 py-2 xl:px-3 xl:py-2.5 text-left flex items-start gap-2.5 ${
                  active
                    ? 'bg-gradient-to-r from-[#172742] to-[#101c30] border border-primary/45 text-foreground shadow-sm hover:bg-[#172742]'
                    : 'border border-transparent text-[#c5d1e2] hover:bg-[#101a2c] hover:text-foreground'
                }`}
              >
                <Icon
                  className={`size-4 mt-0.5 shrink-0 ${
                    active ? 'text-primary' : 'text-muted-foreground'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold flex items-center justify-between gap-1">
                    <span className="truncate">{item.label}</span>
                    {showUpdateDot && (
                      <span className="size-2 rounded-full bg-accent shadow-[0_0_8px_#12d8c8] shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] font-normal text-muted-foreground truncate mt-0.5">
                    {item.desc}
                  </div>
                </div>
              </Button>
            )
          })}
        </div>

        <div className="shrink-0 pt-2.5 mt-2 border-t border-white/[0.06] flex flex-col gap-2">
          <Button
            type="button"
            variant="cyan"
            size="sm"
            onClick={() => setTourOpen((prev) => !prev)}
            className="w-full justify-center"
          >
            <Compass data-icon="inline-start" />
            {tourOpen ? '收起设置引导' : '设置引导'}
          </Button>

          <div className="p-2.5 rounded-xl bg-[#0c1424] border border-primary/18 text-[11px] text-muted-foreground flex flex-col gap-1">
            <div className="flex items-center justify-between gap-1 text-foreground font-medium">
              <span className="truncate">
                {updateState?.currentVersion
                  ? `HexBuddy v${updateState.currentVersion}`
                  : 'HexBuddy'}
              </span>
              {isExperimentalWriteMasterActive(prefs.experimentalClientWrite) ? (
                <Badge variant="amber">实验性写入已开</Badge>
              ) : (
                <Badge variant="cyan">100% 纯只读</Badge>
              )}
            </div>
            <span className="leading-relaxed">
              对局进行中自动静默免打扰，绝不后台抢占网速或弹窗。
            </span>
          </div>
        </div>
      </aside>

      <main
        ref={mainScrollRef}
        className="min-w-0 flex-1 overflow-y-auto overscroll-contain bg-[#060A12]"
      >
        <SettingsSpotlightTour
          open={tourOpen}
          isFirstRun={firstRunTour}
          onSelectSection={onSelectSection}
          onClose={handleCloseTour}
        />

        <div className="px-4 py-4 md:px-6 md:py-5 xl:px-8 xl:py-6">
          <div className="w-full flex flex-col gap-6">
            {activeSection === 'general' && (
              <GeneralSection
                prefs={prefs}
                onPatchPref={patchPref}
                onResetAll={onResetAll}
                onImportedConfig={onImportedConfig}
                onNotify={onNotify}
              />
            )}

            {activeSection === 'hud' && (
              <HudAppearanceSection prefs={prefs} onPatchPref={patchPref} />
            )}

            {activeSection === 'hotkeys' && (
              <HotkeysOcrSection
                settings={settings}
                prefs={prefs}
                diag={diag}
                shortcutStatus={shortcutStatus}
                onPatchSettings={patchSettings}
                onPatchPref={patchPref}
              />
            )}

            {activeSection === 'data' && (
              <>
                <StrategyDataSection
                  prefs={prefs}
                  meta={meta}
                  cacheStats={cacheStats}
                  syncing={syncing}
                  onPatchPref={patchPref}
                  onSyncNow={onSyncNow}
                  onRefreshCacheStats={(stats, payload) => {
                    setCacheStats(stats)
                    onCacheCleared(payload)
                  }}
                  onNotify={onNotify}
                />
                <CnStatsPrivacySection prefs={prefs} onPatchPref={patchPref} onNotify={onNotify} />
              </>
            )}

            {activeSection === 'experimental' && (
              <ExperimentalClientSection
                prefs={prefs}
                onPatchPref={patchPref}
                onNotify={onNotify}
              />
            )}

            {activeSection === 'about' && (
              <>
                <AboutDiagnosticsSection
                  updateState={updateState}
                  diag={diag}
                  meta={meta}
                  updateChannelSlot={
                    <UpdateChannelSection
                      prefs={prefs}
                      onPatchPref={patchPref}
                      onNotify={onNotify}
                    />
                  }
                  feedbackSlot={
                    <DiagnosticReportsSection
                      prefs={prefs}
                      onPatchPref={patchPref}
                      onNotify={onNotify}
                    />
                  }
                  onNotify={onNotify}
                />
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
