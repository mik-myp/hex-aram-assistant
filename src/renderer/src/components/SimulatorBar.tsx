import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUpCircle,
  BookMarked,
  Compass,
  Copy,
  Eye,
  Minus,
  ScanEye,
  Search,
  Settings,
  Square,
  X,
  RefreshCw
} from 'lucide-react'
import type { AppUpdateState, GameLiveState, MainViewTab } from '@shared/types'
import { modeRestriction } from '@shared/gameMode'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

interface SimulatorBarProps {
  gameState: GameLiveState
  commandShortcut: string
  updateState: AppUpdateState | null
  mainView: MainViewTab
  onChangeMainView: (v: MainViewTab) => void
  onOpenCommandPalette: () => void
  onToggleHud: () => void
  onLaunchSimDemo?: (scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy') => void
  onRefreshChampSelectHud?: () => void | Promise<void>
  champSelectRefreshBusy?: boolean
  onJumpToUpdateSection: () => void
}

export const SimulatorBar: React.FC<SimulatorBarProps> = ({
  gameState,
  commandShortcut,
  updateState,
  mainView,
  onChangeMainView,
  onOpenCommandPalette,
  onToggleHud,
  onLaunchSimDemo,
  onRefreshChampSelectHud,
  champSelectRefreshBusy = false,
  onJumpToUpdateSection
}) => {
  const [isMaximized, setIsMaximized] = useState(false)
  const [showDemoMenu, setShowDemoMenu] = useState(false)
  const [internalChampSelectRefreshBusy, setInternalChampSelectRefreshBusy] = useState(false)
  const demoMenuRef = useRef<HTMLDivElement>(null)
  const isMac = navigator.userAgent.includes('Mac')
  const restriction = modeRestriction(gameState)
  const refreshBusy = champSelectRefreshBusy || internalChampSelectRefreshBusy
  const updateLabel = !updateState?.hasUpdate
    ? ''
    : updateState.phase === 'downloading'
      ? `下载更新 ${updateState.downloadPercent}%`
      : updateState.phase === 'downloaded'
        ? updateState.isPortable
          ? `v${updateState.latestVersion} 已下载·查看替换`
          : `v${updateState.latestVersion} 已就绪·点击安装`
        : `新版本 v${updateState.latestVersion}`
  const refreshChampSelectHud = (): void => {
    if (!onRefreshChampSelectHud || refreshBusy) return
    setInternalChampSelectRefreshBusy(true)
    Promise.resolve(onRefreshChampSelectHud()).finally(() =>
      setInternalChampSelectRefreshBusy(false)
    )
  }

  useEffect(() => {
    return window.hexbuddy.onWindowMaximizedChanged(setIsMaximized)
  }, [])

  useEffect(() => {
    if (!showDemoMenu) return
    const onPointerDown = (event: MouseEvent): void => {
      if (demoMenuRef.current && !demoMenuRef.current.contains(event.target as Node)) {
        setShowDemoMenu(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setShowDemoMenu(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [showDemoMenu])

  return (
    <header
      onDoubleClick={() => {
        if (!isMac) window.hexbuddy.toggleMaximizeMain()
      }}
      className={`app-titlebar app-drag h-12 flex items-center justify-between gap-2 border-b border-primary/18 bg-[#080e1a] shadow-[inset_0_-1px_0_rgba(255,255,255,0.03)] shrink-0 ${
        isMac ? 'pl-20 pr-3' : 'pl-3.5 pr-0'
      }`}
    >
      {/* Workspace tabs and global search. */}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div
          title={
            gameState.connectionMode === 'disconnected'
              ? '待命监听中（零后台轮询损耗）'
              : restriction || `已连接：${gameState.connectionMode}`
          }
          className={`size-2 shrink-0 rounded-full ring-2 ring-offset-1 ring-offset-[#080e1a] ${
            gameState.connectionMode === 'disconnected'
              ? 'bg-primary/80 ring-primary/20'
              : restriction
                ? 'bg-amber-400 ring-amber-400/25'
                : 'bg-accent ring-accent/30 shadow-[0_0_8px_#12d8c8]'
          }`}
        />

        <div className="app-no-drag shrink-0">
          <Tabs value={mainView} onValueChange={(val) => onChangeMainView(val as MainViewTab)}>
            <TabsList>
              <TabsTrigger value="heroes" title="英雄攻略图鉴" aria-label="英雄攻略图鉴">
                <Compass />
                <span className="titlebar-tab-label">英雄攻略图鉴</span>
              </TabsTrigger>
              <TabsTrigger value="augments" title="海克斯百科反查" aria-label="海克斯百科反查">
                <BookMarked />
                <span className="titlebar-tab-label">海克斯百科反查</span>
              </TabsTrigger>
              <TabsTrigger value="settings" title="助手设置" aria-label="助手设置">
                <Settings />
                <span className="titlebar-tab-label">助手设置</span>
                {updateState?.hasUpdate && (
                  <span className="size-1.5 rounded-full bg-accent shadow-[0_0_6px_#12d8c8]" />
                )}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenCommandPalette}
          title="速查英雄 / 海克斯 / 装备 / 设置项"
          className="titlebar-search app-no-drag hidden min-w-0 lg:flex items-center justify-between gap-3 h-7.5 px-3 rounded-lg bg-[#0d1626] hover:bg-[#132036] border-primary/18 hover:border-primary/35 text-xs text-muted-foreground hover:text-foreground"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Search className="size-3 shrink-0 text-primary" />
            <span className="truncate">全局速查...</span>
          </span>
          <Kbd className="shrink-0 bg-[#070c16] border-white/10 text-[#c5d1e2]">
            {commandShortcut
              ? commandShortcut
                  .replace(/CommandOrControl/g, isMac ? '⌘' : 'Ctrl')
                  .replace(/\bSuper\b/g, isMac ? '⌘' : 'Win')
                  .replace(/\bControl\b/g, 'Ctrl')
              : '未绑定'}
          </Kbd>
        </Button>
      </div>

      {/* Right: Action Buttons + Custom Frameless Window Controls on Windows/Linux */}
      <div className="app-no-drag flex shrink-0 items-center h-full">
        <div className="flex items-center gap-1.5 pr-2">
          {(gameState.connectionMode === 'lcu-champ-select' ||
            gameState.connectionMode === 'disconnected') &&
            onRefreshChampSelectHud && (
              <Button
                variant="secondary"
                size="sm"
                className="max-w-44"
                disabled={refreshBusy}
                onClick={refreshChampSelectHud}
                title="立即重新读取选人状态并显示原位 HUD"
                aria-label="刷新选人 HUD"
              >
                <RefreshCw
                  data-icon="inline-start"
                  className={refreshBusy ? 'animate-spin' : undefined}
                />
                <span className="titlebar-action-label truncate">
                  {refreshBusy ? '刷新选人 HUD…' : '刷新 HUD'}
                </span>
              </Button>
            )}
          {updateState?.hasUpdate && (
            <Button
              variant="cyan"
              size="sm"
              className="rounded-full"
              onClick={onJumpToUpdateSection}
              title={updateLabel}
              aria-label={updateLabel}
            >
              <ArrowUpCircle data-icon="inline-start" />
              <span className="titlebar-action-label max-w-52 truncate">{updateLabel}</span>
            </Button>
          )}

          {onLaunchSimDemo && (
            <div ref={demoMenuRef} className="relative">
              <Button
                variant={gameState.connectionMode === 'simulator' ? 'default' : 'secondary'}
                size="sm"
                onClick={() => setShowDemoMenu((v) => !v)}
                title="HUD 位置校准"
                aria-label="HUD 位置校准"
                aria-expanded={showDemoMenu}
              >
                <ScanEye data-icon="inline-start" />
                <span className="titlebar-action-label">位置校准</span>
              </Button>

              {showDemoMenu && (
                <div
                  onMouseLeave={() => setShowDemoMenu(false)}
                  className="absolute right-0 mt-1.5 w-60 rounded-xl bg-popover border border-primary/40 shadow-2xl py-1.5 z-50 text-xs"
                >
                  {(gameState.connectionMode === 'lcu-champ-select' ||
                    gameState.connectionMode === 'live-in-game') && (
                    <p
                      role="status"
                      className="px-3 py-2 text-[11px] text-amber-200 border-b border-primary/20 leading-relaxed"
                    >
                      已检测到真实
                      {gameState.connectionMode === 'lcu-champ-select' ? '选人' : '对局'}
                      ，请直接点击右侧「开关原位 HUD」
                    </p>
                  )}
                  {(
                    [
                      { key: 'champ-select', label: '① 校准：选人替补席贴标' },
                      { key: 'level-7-pick', label: '② 校准：局内三选一贴标' },
                      { key: 'fountain-buy', label: '③ 校准：阵亡泉水出装' },
                      { key: 'off', label: '退出位置校准' }
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setShowDemoMenu(false)
                        onLaunchSimDemo(item.key)
                      }}
                      className={`w-full px-3 py-2 text-left transition cursor-pointer ${
                        item.key === 'off'
                          ? 'text-muted-foreground hover:text-foreground hover:bg-white/[0.06] border-t border-white/[0.06] mt-1'
                          : 'text-foreground hover:bg-primary/15 hover:text-secondary-foreground'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <Button
            variant="cyan"
            size="sm"
            onClick={onToggleHud}
            title="显示/隐藏全屏透明穿透原位 HUD"
            aria-label="开关原位 HUD"
          >
            <Eye data-icon="inline-start" />
            <span className="titlebar-action-label">开关原位 HUD</span>
          </Button>
        </div>

        {/* Custom Dark-Gold Frameless Window Controls (Windows / Linux) */}
        {!isMac && (
          <div className="flex items-center h-full border-l border-primary/15">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => window.hexbuddy.minimizeMain()}
              title="最小化"
              aria-label="最小化"
              className="h-full w-11 rounded-none text-muted-foreground hover:bg-white/8 hover:text-foreground"
            >
              <Minus className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => window.hexbuddy.toggleMaximizeMain()}
              title={isMaximized ? '向下还原' : '最大化'}
              aria-label={isMaximized ? '向下还原' : '最大化'}
              className="h-full w-11 rounded-none text-muted-foreground hover:bg-white/8 hover:text-foreground"
            >
              {isMaximized ? <Copy className="size-3" /> : <Square className="size-3" />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => window.hexbuddy.closeMain()}
              title="关闭（默认休眠至系统托盘）"
              aria-label="关闭"
              className="h-full w-11 rounded-none text-muted-foreground hover:bg-destructive hover:text-white"
            >
              <X className="size-4" />
            </Button>
          </div>
        )}
      </div>
    </header>
  )
}
