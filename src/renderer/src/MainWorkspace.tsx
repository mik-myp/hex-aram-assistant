import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { SimulatorBar } from './components/SimulatorBar'
import { TierRadar } from './components/TierRadar'
import { HeroGuide } from './components/HeroGuide'
import { EnvironmentReadinessStrip } from './components/EnvironmentReadinessStrip'
import { UpdatePromptDialog } from './components/UpdatePromptDialog'
import { shouldOpenStartupUpdatePrompt } from '@shared/updatePrompt'
import { SettingsCenter } from './features/settings/SettingsCenter'
import { Button } from '@/components/ui/button'
import { useWorkspaceBootstrap } from './hooks/useWorkspaceBootstrap'
import type { MainViewTab, SettingsSectionId } from '@shared/types'
import { matchesShortcut } from '@shared/shortcutKeys'
import { ipcErrorMessage } from './lib/ipcError'

const AugmentDex = lazy(() =>
  import('./components/AugmentDex').then((m) => ({ default: m.AugmentDex }))
)
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
)

export const MainWorkspace: React.FC = () => {
  const ws = useWorkspaceBootstrap()
  const [mainView, setMainView] = useState<MainViewTab>('heroes')
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('general')
  const [focusHotkeysOcrRequest, setFocusHotkeysOcrRequest] = useState<number | undefined>(
    undefined
  )
  const [focusDiagnosticsRequest, setFocusDiagnosticsRequest] = useState<number | undefined>(
    undefined
  )
  const [dexFocus, setDexFocus] = useState<{ id: string; seq: number } | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)
  const [firstRunTourActive, setFirstRunTourActive] = useState(false)
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null)
  const autoGuidedRef = useRef(false)
  const staleRecheckTriggeredRef = useRef(false)

  const jumpToAugment = (aid: string): void => {
    setDexFocus((prev) => ({ id: aid, seq: (prev?.seq ?? 0) + 1 }))
    setMainView('augments')
  }

  useEffect(() => {
    document.documentElement.dataset.fontScale = ws.prefs?.uiFontScale || 'comfortable'
    return () => {
      delete document.documentElement.dataset.fontScale
    }
  }, [ws.prefs?.uiFontScale])

  // On first launch, enter Settings with the unified Settings Guide active.
  // Players can customize as they walk through, or skip anytime to use the pre-tuned defaults.
  useEffect(() => {
    if (!ws.prefs || autoGuidedRef.current) return
    autoGuidedRef.current = true
    if (ws.prefs.onboardingDismissed === false) {
      setSettingsSection('general')
      setMainView('settings')
      setFirstRunTourActive(true)
    }
  }, [ws.prefs])

  useEffect(() => {
    if (ws.focusLiveHeroSeq === 0 || !ws.liveHeroId) return
    setFirstRunTourActive(false)
    setMainView('heroes')
  }, [ws.focusLiveHeroSeq, ws.liveHeroId])

  useEffect(() => {
    if (
      staleRecheckTriggeredRef.current ||
      !ws.updateState ||
      !ws.gameState ||
      ws.gameState.connectionMode !== 'disconnected'
    ) {
      return
    }
    const { phase, checkedAt } = ws.updateState
    const isStaleCheck = checkedAt !== null && Date.now() - checkedAt >= 6 * 60 * 60 * 1000
    if ((phase === 'up-to-date' || phase === 'error' || phase === 'idle') && isStaleCheck) {
      staleRecheckTriggeredRef.current = true
      void window.hexbuddy.checkForUpdates().catch(() => {})
    }
  }, [ws.updateState, ws.gameState])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || document.querySelector('[data-shortcut-recording="true"]')) return
      if (
        ws.shortcutStatus?.command?.registered !== false &&
        matchesShortcut(e, ws.settings?.shortcutCommand || '', navigator.userAgent.includes('Mac'))
      ) {
        e.preventDefault()
        setCommandOpen((prev) => {
          if (!prev) window.hexbuddy.recordUiTelemetry?.('commandPaletteOpen')
          return !prev
        })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [ws.settings?.shortcutCommand, ws.shortcutStatus?.command])

  const handleLaunchSimDemo = (
    scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy'
  ): void => {
    window.hexbuddy
      .setSimulator(scene)
      .then(() => {
        if (scene !== 'off')
          ws.showNotice('已开启 HUD 位置校准，点击「出装」查看简要建议与可选路线')
      })
      .catch((error: unknown) =>
        ws.showNotice(ipcErrorMessage(error, '无法开启 HUD 位置校准，请稍后重试'))
      )
  }

  if (!ws.meta || !ws.gameState || !ws.settings || !ws.prefs) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-background text-primary text-sm">
        正在加载海斗攻略图鉴...
      </div>
    )
  }

  const isHeroFav = ws.selectedHeroId ? ws.prefs.favoriteHeroIds.includes(ws.selectedHeroId) : false
  const isMac = navigator.userAgent.includes('Mac')
  const updatePrefs = async (patch: Partial<typeof ws.prefs>): Promise<boolean> => {
    try {
      ws.setPrefs(await window.hexbuddy.savePrefs(patch))
      return true
    } catch (error: unknown) {
      ws.showNotice(ipcErrorMessage(error, '保存偏好设置失败，请稍后重试'))
      return false
    }
  }

  const finishFirstRunTour = (jumpToHeroes: boolean, completed = true): void => {
    setFirstRunTourActive(false)
    if (!ws.prefs?.onboardingDismissed) {
      window.hexbuddy.recordUiTelemetry?.(completed ? 'onboardingCompleted' : 'onboardingSkipped')
      void updatePrefs({ onboardingDismissed: true })
    }
    if (jumpToHeroes) {
      setMainView('heroes')
    }
  }

  return (
    <div
      className={`h-screen w-screen flex flex-col bg-background text-foreground overflow-hidden ${
        !isMac ? 'border border-primary/22' : ''
      }`}
    >
      <SimulatorBar
        commandShortcut={ws.settings.shortcutCommand}
        gameState={ws.gameState}
        updateState={ws.updateState}
        mainView={mainView}
        onChangeMainView={(nextView) => {
          if (firstRunTourActive && nextView !== 'settings') {
            finishFirstRunTour(false, false)
          }
          if (nextView !== mainView) {
            window.hexbuddy.recordUiTelemetry?.(
              nextView === 'heroes'
                ? 'tabHeroDetail'
                : nextView === 'augments'
                  ? 'tabAugmentDex'
                  : 'tabSettings'
            )
          }
          setMainView(nextView)
        }}
        onOpenCommandPalette={() => {
          window.hexbuddy.recordUiTelemetry?.('commandPaletteOpen')
          setCommandOpen(true)
        }}
        onLaunchSimDemo={handleLaunchSimDemo}
        onToggleHud={async () => {
          const visible = await window.hexbuddy.toggleMiniOverlay()
          ws.showNotice(visible ? '已开启全屏透明穿透原位 HUD' : '已隐藏原位 HUD')
        }}
        onRefreshChampSelectHud={async () => {
          try {
            await window.hexbuddy.refreshChampSelectHud()
            ws.showNotice('已重新读取选人状态并显示原位 HUD')
          } catch (error: unknown) {
            ws.showNotice(ipcErrorMessage(error, '选人 HUD 刷新失败，请稍后重试'))
          }
        }}
        onJumpToUpdateSection={() => {
          setSettingsSection('about')
          setMainView('settings')
        }}
      />

      {ws.toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-[#142338] border border-accent/50 text-xs text-foreground shadow-xl">
          {ws.toast}
        </div>
      )}

      {(ws.gameState.experimentalFlow?.pendingAutoAcceptAt ||
        ws.gameState.experimentalFlow?.pendingAutoPlayAgainAt) && (
        <div
          role="status"
          className="fixed bottom-12 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-full border border-amber-400/60 bg-[#17120A]/95 px-4 py-1.5 text-xs text-amber-100 shadow-2xl"
        >
          {ws.gameState.experimentalFlow.pendingAutoAcceptAt ? (
            <>
              <span>即将自动接受对局…</span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-auto bg-amber-500/25 px-2 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/40 hover:text-amber-100"
                onClick={() => {
                  void window.hexbuddy.skipAutoAccept().then((res) => ws.showNotice(res.message))
                }}
              >
                本次跳过
              </Button>
            </>
          ) : (
            <>
              <span>结算完成，即将自动回到房间…</span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-auto bg-amber-500/25 px-2 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/40 hover:text-amber-100"
                onClick={() => {
                  void window.hexbuddy
                    .cancelAutoPlayAgain()
                    .then((res) => ws.showNotice(res.message))
                }}
              >
                留在结算页
              </Button>
            </>
          )}
        </div>
      )}

      {mainView === 'settings' ? (
        <SettingsCenter
          settings={ws.settings}
          prefs={ws.prefs}
          meta={ws.meta}
          shortcutStatus={ws.shortcutStatus}
          updateState={ws.updateState}
          syncing={ws.syncing}
          activeSection={settingsSection}
          focusHotkeysOcrRequest={focusHotkeysOcrRequest}
          focusDiagnosticsRequest={focusDiagnosticsRequest}
          firstRunTour={firstRunTourActive}
          onFinishFirstRunTour={() => finishFirstRunTour(true)}
          onSelectSection={setSettingsSection}
          onSyncNow={ws.handleSyncNow}
          onUpdatePrefs={updatePrefs}
          onUpdateSettings={async (nextSettings) => {
            const updated = await window.hexbuddy.saveSettings(nextSettings)
            ws.setSettings(updated)
            const st = await window.hexbuddy.getShortcutStatus()
            ws.setShortcutStatus(st)
          }}
          onResetAll={async () => {
            const res = await window.hexbuddy.resetAllToDefaults()
            ws.setSettings(res.settings)
            ws.setPrefs(res.prefs)
            ws.setShortcutStatus(res.shortcutStatus)
            return res.message
          }}
          onImportedConfig={(payload) => {
            if (payload.settings) ws.setSettings(payload.settings)
            if (payload.prefs) ws.setPrefs(payload.prefs)
            if (payload.shortcutStatus) ws.setShortcutStatus(payload.shortcutStatus)
          }}
          onCacheCleared={ws.handleCacheCleared}
          onNotify={ws.showNotice}
        />
      ) : mainView === 'augments' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
              正在加载海克斯百科...
            </div>
          }
        >
          <AugmentDex
            augments={ws.augments}
            heroes={ws.heroes}
            items={ws.items}
            initialAugmentId={dexFocus?.id ?? null}
            focusSeq={dexFocus?.seq ?? 0}
            onJumpToHero={(hid) => {
              ws.setSelectedHeroId(hid)
              setMainView('heroes')
            }}
          />
        </Suspense>
      ) : (
        <div className="flex-1 flex min-h-0">
          <TierRadar
            heroes={ws.heroes}
            selectedHeroId={ws.selectedHeroId}
            liveHeroId={ws.liveHeroId}
            favoriteHeroIds={ws.prefs.favoriteHeroIds}
            onSelectHero={ws.setSelectedHeroId}
            onToggleFavorite={ws.handleToggleFavoriteHero}
          />

          {ws.heroGuide ? (
            <HeroGuide
              guide={ws.heroGuide}
              augments={ws.augments}
              items={ws.items}
              isFavorite={isHeroFav}
              minSampleThreshold={ws.prefs.minSampleThreshold ?? 0}
              defaultItemStatScope={ws.prefs.defaultItemStatScope ?? 'all'}
              onUpdatePrefs={(patch) => void updatePrefs(patch)}
              onToggleFavorite={() =>
                ws.selectedHeroId && ws.handleToggleFavoriteHero(ws.selectedHeroId)
              }
              onOpenInAugmentDex={jumpToAugment}
            />
          ) : null}
        </div>
      )}

      {commandOpen ? (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandOpen}
            onOpenChange={setCommandOpen}
            heroes={ws.heroes}
            augments={ws.augments}
            items={ws.items}
            itemRecipes={ws.itemRecipes}
            onSelectHero={(hid) => {
              ws.setSelectedHeroId(hid)
              setMainView('heroes')
            }}
            onSelectAugment={jumpToAugment}
            onSelectSetting={(section) => {
              setSettingsSection(section)
              setMainView('settings')
            }}
          />
        </Suspense>
      ) : null}

      {ws.updateState &&
      shouldOpenStartupUpdatePrompt({
        updateState: ws.updateState,
        connectionMode: ws.gameState.connectionMode,
        firstRunTourActive,
        commandOpen,
        ignoredUpdateVersion: ws.prefs.ignoredUpdateVersion,
        sessionDismissedVersion: dismissedUpdateVersion
      }) ? (
        <UpdatePromptDialog
          open
          updateState={ws.updateState}
          onDismissForSession={() =>
            setDismissedUpdateVersion(ws.updateState?.latestVersion ?? null)
          }
          onSkipVersion={(version) => {
            setDismissedUpdateVersion(version)
            void updatePrefs({ ignoredUpdateVersion: version })
            ws.showNotice(`已跳过 v${version} 的自动弹窗提醒，仍可在设置中随时更新`)
          }}
          onNotify={ws.showNotice}
        />
      ) : null}

      <EnvironmentReadinessStrip
        gameState={ws.gameState}
        prefs={ws.prefs}
        onOpenSettings={(section, focus) => {
          setSettingsSection(section)
          setMainView('settings')
          if (focus === 'ocr') setFocusHotkeysOcrRequest((previous) => (previous ?? 0) + 1)
          if (focus === 'diagnostics') setFocusDiagnosticsRequest((previous) => (previous ?? 0) + 1)
        }}
      />
    </div>
  )
}
