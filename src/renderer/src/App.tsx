import React, { useEffect, useState } from 'react'
import { SimulatorBar } from './components/SimulatorBar'
import { TierRadar } from './components/TierRadar'
import { AugmentDex } from './components/AugmentDex'
import { HeroGuide } from './components/HeroGuide'
import { MatchHistoryView } from './components/MatchHistoryView'
import { CommandPalette } from './components/CommandPalette'
import { OnboardingBanner } from './components/OnboardingBanner'
import { BorderlessGuideBanner } from './components/BorderlessGuideBanner'
import { MiniOverlay } from './features/hud/MiniOverlay'
import { SettingsCenter } from './features/settings/SettingsCenter'
import { useWorkspaceBootstrap } from './hooks/useWorkspaceBootstrap'
import type { MainViewTab, SettingsSectionId } from '@shared/types'
import { matchesShortcut } from '@shared/shortcutKeys'
import { ipcErrorMessage } from './lib/ipcError'

export const App: React.FC = () => {
  if (window.location.hash === '#mini') {
    return <MiniOverlay />
  }
  return <MainWorkspace />
}

const MainWorkspace: React.FC = () => {
  const ws = useWorkspaceBootstrap()
  const [mainView, setMainView] = useState<MainViewTab>('heroes')
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('general')
  const [focusCnStats, setFocusCnStats] = useState(false)
  const [dexFocus, setDexFocus] = useState<{ id: string; seq: number } | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)
  const jumpToAugment = (aid: string): void => {
    setDexFocus((prev) => ({ id: aid, seq: (prev?.seq ?? 0) + 1 }))
    setMainView('augments')
  }
  useEffect(() => {
    document.documentElement.dataset.fontScale = ws.prefs?.uiFontScale || 'comfortable'
    return () => { delete document.documentElement.dataset.fontScale }
  }, [ws.prefs?.uiFontScale])
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || document.querySelector('[data-shortcut-recording="true"]')) return
      if (ws.shortcutStatus?.command?.registered !== false &&
          matchesShortcut(e, ws.settings?.shortcutCommand || '', navigator.userAgent.includes('Mac'))) {
        e.preventDefault()
        setCommandOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [ws.settings?.shortcutCommand, ws.shortcutStatus?.command])

  const handleLaunchSimDemo = (
    scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy'
  ): void => {
    window.hexbuddy.setSimulator(scene).then(() => {
      if (scene !== 'off') ws.showNotice('已开启演练，点击「出装」查看简要建议与可选路线')
    }).catch((error: unknown) => ws.showNotice(ipcErrorMessage(error, '无法开启演练，请稍后重试')))
  }

  if (!ws.meta || !ws.gameState || !ws.settings || !ws.prefs) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-background text-primary text-sm">
        正在加载海斗攻略图鉴...
      </div>
    )
  }

  const isHeroFav = ws.selectedHeroId
    ? ws.prefs.favoriteHeroIds.includes(ws.selectedHeroId)
    : false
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
        onChangeMainView={setMainView}
        onOpenCommandPalette={() => setCommandOpen(true)}
        onSelectSimScene={handleLaunchSimDemo}
        onToggleHud={async () => {
          const visible = await window.hexbuddy.toggleMiniOverlay()
          ws.showNotice(visible ? '已开启全屏透明穿透原位 HUD' : '已隐藏原位 HUD')
        }}
        onJumpToUpdateSection={() => {
          setSettingsSection('about')
          setMainView('settings')
        }}
      />

      <BorderlessGuideBanner gameState={ws.gameState} />
      {!ws.prefs.onboardingDismissed && (
        <OnboardingBanner
          onStartSimDemo={() => handleLaunchSimDemo('level-7-pick')}
          enableCnStatsContribution={ws.prefs.enableCnStatsContribution !== false}
          onOpenCnStats={() => { setFocusCnStats(true); setSettingsSection('data'); setMainView('settings') }}
          onDismiss={async () => {
            const updated = await window.hexbuddy.savePrefs({ onboardingDismissed: true })
            ws.setPrefs(updated)
          }}
        />
      )}

      {ws.toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-[#142338] border border-accent/50 text-xs text-foreground shadow-xl">
          {ws.toast}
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
          focusCnStats={focusCnStats}
          onSelectSection={section => { setSettingsSection(section); setFocusCnStats(false) }}
          onSwitchDataset={ws.handleSwitchDataset}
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
          onOpenSimPreview={() => handleLaunchSimDemo('level-7-pick')}
          onNotify={ws.showNotice}
        />
      ) : mainView === 'history' ? (
        <MatchHistoryView
          heroes={ws.heroes}
          augments={ws.augments}
          items={ws.items}
          onJumpToHero={(hid) => { ws.setSelectedHeroId(hid); setMainView('heroes') }}
          onJumpToAugment={jumpToAugment}
          onOpenCnStats={() => { setFocusCnStats(true); setSettingsSection('data'); setMainView('settings') }}
          onNotify={ws.showNotice}
        />
      ) : mainView === 'augments' ? (
        <AugmentDex
          augments={ws.augments}
          heroes={ws.heroes}
          favoriteAugmentIds={ws.prefs.favoriteAugmentIds || []}
          blacklistedAugmentIds={ws.prefs.blacklistedAugmentIds || []}
          onUpdatePrefs={async (patch) => { await updatePrefs(patch) }}
          initialAugmentId={dexFocus?.id ?? null}
          focusSeq={dexFocus?.seq ?? 0}
          onJumpToHero={(hid) => { ws.setSelectedHeroId(hid); setMainView('heroes') }}
        />
      ) : (
        <div className="flex-1 flex min-h-0">
          <TierRadar
            heroes={ws.heroes}
            selectedHeroId={ws.selectedHeroId}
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
              onToggleFavorite={() =>
                ws.selectedHeroId && ws.handleToggleFavoriteHero(ws.selectedHeroId)
              }
              onOpenInAugmentDex={jumpToAugment}
            />
          ) : null}
        </div>
      )}

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        heroes={ws.heroes}
        augments={ws.augments}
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
    </div>
  )
}
