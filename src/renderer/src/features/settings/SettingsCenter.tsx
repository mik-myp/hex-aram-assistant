import type { ItemRecipe } from '@shared/seedExtensions'
import React, { useEffect, useRef, useState } from 'react'
import {
  ScanEye,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react'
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
import { AboutDiagnosticsSection } from './sections/AboutDiagnosticsSection'
import { UpdateChannelSection } from './sections/UpdateChannelSection'
import { DiagnosticReportsSection } from './sections/DiagnosticReportsSection'
import { GeneralSection } from './sections/GeneralSection'
import { HotkeysOcrSection } from './sections/HotkeysOcrSection'
import { HudAppearanceSection } from './sections/HudAppearanceSection'
import { StrategyDataSection } from './sections/StrategyDataSection'
import { CnStatsPrivacySection } from './sections/CnStatsPrivacySection'

export interface SettingsCenterProps {
  settings: AppSettings
  prefs: UserPreferences
  meta: DatasetMetadata
  shortcutStatus: ShortcutStatusMap | null
  updateState: AppUpdateState | null
  syncing: boolean
  activeSection: SettingsSectionId
  focusHotkeysOcrRequest?: number
  focusCnStats?: boolean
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
  onOpenSimPreview: (scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy') => void
  onNotify: (msg: string) => void
}

const SECTION_NAV: Array<{
  id: SettingsSectionId
  label: string
  desc: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: 'general', label: '常规与数据', desc: '字号、自启、备份与隐私', icon: SlidersHorizontal },
  { id: 'hud', label: 'HUD 外观与热键', desc: '实时预览、位置校准与按键', icon: ScanEye },
  { id: 'about', label: '诊断与关于', desc: '在线升级、诊断与开源协议', icon: ShieldCheck }
]

let consumedHotkeysOcrRequest: number | undefined

export const SettingsCenter: React.FC<SettingsCenterProps> = ({
  settings,
  prefs,
  meta,
  shortcutStatus,
  updateState,
  syncing,
  activeSection,
  focusHotkeysOcrRequest,
  focusCnStats,
  onSelectSection,
  onSyncNow,
  onUpdatePrefs,
  onUpdateSettings,
  onResetAll,
  onImportedConfig,
  onCacheCleared,
  onOpenSimPreview,
  onNotify
}) => {
  const [diag, setDiag] = useState<DiagnosticSummary | null>(null)
  const [cacheStats, setCacheStats] = useState<CacheStatsInfo | null>(null)
  const [autoSaveFlash, setAutoSaveFlash] = useState(false)
  const saveFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (activeSection === 'general' && focusCnStats) {
      const target = document.getElementById('cn-stats-privacy')
      target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true })
    }
  }, [activeSection, focusCnStats])

  useEffect(() => {
    if (activeSection === 'hud' && focusHotkeysOcrRequest !== undefined &&
        focusHotkeysOcrRequest !== consumedHotkeysOcrRequest) {
      const target = document.getElementById('settings-hotkeys-ocr')
      if (target) {
        consumedHotkeysOcrRequest = focusHotkeysOcrRequest
        target.scrollIntoView({ block: 'start', behavior: 'smooth' })
        target.focus({ preventScroll: true })
      }
    }
  }, [activeSection, focusHotkeysOcrRequest])

  useEffect(() => () => {
    if (saveFlashTimer.current) clearTimeout(saveFlashTimer.current)
  }, [])

  useEffect(() => {
    let mounted = true
    window.hexbuddy.getDiagnostics().then((d) => { if (mounted) setDiag(d) }).catch(() => {})
    window.hexbuddy.getCacheStats().then((c) => { if (mounted) setCacheStats(c) }).catch(() => {})
    return () => { mounted = false }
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
    if (!await onUpdatePrefs(patch)) {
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

  return (
    <div className="flex-1 flex min-h-0 bg-background">
      <aside className="w-64 shrink-0 border-r border-border bg-[#090f1a] flex flex-col justify-between p-3">
        <div className="flex flex-col gap-1">
          <div className="px-2.5 py-2 mb-1 flex items-center justify-between">
            <span className="text-xs font-bold text-primary tracking-wide">助手设置中心</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors ${
                autoSaveFlash
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-white/5 text-muted-foreground border-white/10'
              }`}
            >
              {autoSaveFlash ? '✓ 已自动保存' : '即改即存'}
            </span>
          </div>

          {SECTION_NAV.map((item) => {
            const Icon = item.icon
            const active = activeSection === item.id
            const showUpdateDot = item.id === 'about' && Boolean(updateState?.hasUpdate)
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full rounded-lg px-3 py-2.5 text-left transition flex items-start gap-2.5 cursor-pointer ${
                  active
                    ? 'bg-[#16243b] border border-primary/45 text-foreground shadow-sm'
                    : 'border border-transparent text-[#c8c1b2] hover:bg-[#111b2c] hover:text-foreground'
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
                      <span className="size-2 rounded-full bg-accent shadow-[0_0_8px_#0ac8b9] shrink-0" />
                    )}
                  </div>
                  <div className="text-2xs text-muted-foreground truncate mt-0.5">
                    {item.desc}
                  </div>
                </div>
              </button>
            )
          })}
        </div>

        <div className="p-2.5 rounded-lg bg-[#0d1524] border border-border text-[11px] text-muted-foreground flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-foreground font-medium">
            <span>
              {updateState?.currentVersion ? `HexBuddy v${updateState.currentVersion}` : 'HexBuddy'}
            </span>
            <Badge variant="cyan">100% 纯只读</Badge>
          </div>
          <span>对局进行中自动静默免打扰，绝不后台抢占网速或弹窗。</span>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="w-full flex flex-col gap-6">
          {activeSection === 'general' && (
            <>
              <GeneralSection prefs={prefs} onPatchPref={patchPref} onResetAll={onResetAll}
                onImportedConfig={onImportedConfig} onNotify={onNotify} />
              <StrategyDataSection prefs={prefs} meta={meta} cacheStats={cacheStats} syncing={syncing}
                onPatchPref={patchPref} onSyncNow={onSyncNow}
                onRefreshCacheStats={(stats, payload) => { setCacheStats(stats); onCacheCleared(payload) }}
                onNotify={onNotify} />
              <CnStatsPrivacySection prefs={prefs} onPatchPref={patchPref} onNotify={onNotify} />
            </>
          )}

          {activeSection === 'hud' && (
            <>
              <HudAppearanceSection prefs={prefs} onPatchPref={patchPref} onOpenSimPreview={onOpenSimPreview} />
              <div id="settings-hotkeys-ocr" tabIndex={-1}>
                <HotkeysOcrSection settings={settings} prefs={prefs} shortcutStatus={shortcutStatus}
                  onPatchSettings={patchSettings} onPatchPref={patchPref} />
              </div>
            </>
          )}

          {activeSection === 'about' && (
            <>
              <UpdateChannelSection prefs={prefs} onPatchPref={patchPref} onNotify={onNotify} />
              <AboutDiagnosticsSection
                updateState={updateState}
                diag={diag}
                meta={meta}
                onNotify={onNotify}
              />
              <DiagnosticReportsSection prefs={prefs} onPatchPref={patchPref} onNotify={onNotify} />
            </>
          )}
        </div>
      </main>
    </div>
  )
}
