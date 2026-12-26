import React, { useCallback, useState } from 'react'
import { X } from 'lucide-react'
import {
  clamp,
  computeGameAugmentCardBoxesForCount,
  resolveClientEffectiveRect,
  SIMULATOR_RESOLUTION_PRESETS
} from '@shared/layoutGeometry'
import type { HudDensityMode, OverlayOpacityMode } from '@shared/types'
import { modeRestriction } from '@shared/gameMode'
import { HudSimulatorDock } from './components/HudSimulatorDock'
import { HudSimulatorUnderlay } from './components/HudSimulatorUnderlay'
import { HudSpatialBadgesLayer } from './components/HudSpatialBadgesLayer'
import { HudTopControlBar } from './components/HudTopControlBar'
import { computeChampSelectBriefCoords } from './components/HudChampSelectBriefCard'
import { computeSubsetCardCompareCoords } from './components/HudSubsetCardCompare'
import { computeChampSelectActionPanelCoords } from './components/HudChampSelectActionPanel'
import { HudBootstrapFallback } from './components/HudBootstrapFallback'
import { useHudSession, type CustomScreenshotState } from './useHudSession'
import { useHudDraggable } from './useHudDraggable'
import { hasActiveAugmentOffer, shouldShowShoppingDrawer } from './hudPresentation'

export const MiniOverlay: React.FC = () => {
  const session = useHudSession()
  const [showSlotRefresh, setShowSlotRefresh] = useState(false)
  const [showWireframe, setShowWireframe] = useState<boolean>(true)
  const [simActionPanelPreview, setSimActionPanelPreview] = useState<boolean>(true)
  const [customScreenshot, setCustomScreenshot] = useState<CustomScreenshotState | null>(null)

  const { gameState, prefs, heroes, augments, items, benchList, subsetCards, advice, hostSize } =
    session

  const isSimulator = gameState?.connectionMode === 'simulator'
  const isChampSelect =
    gameState?.connectionMode === 'lcu-champ-select' ||
    (isSimulator && gameState?.simulatorScene === 'champ-select')
  const isCompactWindow = !isSimulator && gameState?.hudWindowContext?.mode === 'compact-bar'
  const userHudScale = prefs?.hudScale ?? 1

  const activePreset =
    SIMULATOR_RESOLUTION_PRESETS.find((p) => p.id === session.simPresetId) || null
  let viewportW = hostSize?.w ?? 1920
  let viewportH = hostSize?.h ?? 1080
  let stageFitScale = 1

  if (isSimulator) {
    if (customScreenshot) {
      viewportW = customScreenshot.width
      viewportH = customScreenshot.height
    } else if (activePreset) {
      viewportW = activePreset.width
      viewportH = activePreset.height
    }
    const availW = Math.max(320, hostSize.w - (activePreset || customScreenshot ? 40 : 0))
    const availH = Math.max(240, hostSize.h - (activePreset || customScreenshot ? 118 : 0))
    if (activePreset || customScreenshot) {
      stageFitScale = Math.min(availW / viewportW, availH / viewportH, 1)
    }
  }

  const clientEffective = resolveClientEffectiveRect(
    viewportW,
    viewportH,
    isChampSelect ? gameState?.clientZoomScale : null
  )
  const hudUiScale =
    clamp(
      (isChampSelect
        ? clientEffective.height
        : !isSimulator
          ? (gameState?.hudWindowContext?.clientDipHeight ?? viewportH)
          : viewportH) / 1080,
      0.66,
      2.15
    ) * userHudScale

  const baseTopBarCenterX = isCompactWindow
    ? Math.round(viewportW / 2)
    : isChampSelect
      ? prefs?.hudChampTopBarPos
        ? clientEffective.x + prefs.hudChampTopBarPos.x * clientEffective.width
        : clientEffective.x + clientEffective.width / 2
      : prefs?.hudLiveTopBarPos
        ? prefs.hudLiveTopBarPos.x * viewportW
        : viewportW / 2
  const baseTopBarTopPx = isCompactWindow
    ? 8
    : isChampSelect
      ? prefs?.hudChampTopBarPos
        ? clientEffective.y + prefs.hudChampTopBarPos.y * clientEffective.height
        : clientEffective.y + clientEffective.height * 0.158
      : prefs?.hudLiveTopBarPos
        ? prefs.hudLiveTopBarPos.y * viewportH
        : 8

  const commitTopBarCanvasDelta = useCallback(
    (dx: number, dy: number) => {
      if (isChampSelect) {
        const nextCenterX = clamp(
          baseTopBarCenterX + dx,
          clientEffective.x + 48,
          Math.max(clientEffective.x + 48, clientEffective.x + clientEffective.width - 48)
        )
        const nextTopY = clamp(
          baseTopBarTopPx + dy,
          clientEffective.y + 4,
          Math.max(clientEffective.y + 4, clientEffective.y + clientEffective.height - 36)
        )
        const x = Number(
          clamp(
            (nextCenterX - clientEffective.x) / Math.max(1, clientEffective.width),
            0.05,
            0.95
          ).toFixed(4)
        )
        const y = Number(
          clamp(
            (nextTopY - clientEffective.y) / Math.max(1, clientEffective.height),
            0,
            0.92
          ).toFixed(4)
        )
        void window.hexbuddy.savePrefs({ hudChampTopBarPos: { x, y } })
        return
      }
      const nextCenterX = clamp(baseTopBarCenterX + dx, 48, Math.max(48, viewportW - 48))
      const nextTopY = clamp(baseTopBarTopPx + dy, 4, Math.max(4, viewportH - 36))
      const x = Number(clamp(nextCenterX / Math.max(1, viewportW), 0.05, 0.95).toFixed(4))
      const y = Number(clamp(nextTopY / Math.max(1, viewportH), 0, 0.92).toFixed(4))
      void window.hexbuddy.savePrefs({ hudLiveTopBarPos: { x, y } })
    },
    [baseTopBarCenterX, baseTopBarTopPx, clientEffective, isChampSelect, viewportH, viewportW]
  )

  const resetTopBarPosition = useCallback(() => {
    void window.hexbuddy.savePrefs(
      isChampSelect ? { hudChampTopBarPos: null } : { hudLiveTopBarPos: null }
    )
  }, [isChampSelect])

  const topBarDrag = useHudDraggable({
    mode: isCompactWindow ? 'compact-window' : 'canvas',
    stageScale: stageFitScale,
    onCommitCanvasDelta: commitTopBarCanvasDelta,
    onReset: resetTopBarPosition,
    enterInteractive: session.enterInteractive,
    leaveInteractive: session.leaveInteractive
  })

  const commitChampBriefDelta = useCallback(
    (dx: number, dy: number) => {
      const { left, top } = computeChampSelectBriefCoords(
        clientEffective,
        hudUiScale,
        prefs?.hudChampBriefPos,
        { dx, dy }
      )
      const x = Number(
        clamp((left - clientEffective.x) / Math.max(1, clientEffective.width), 0, 0.9).toFixed(4)
      )
      const y = Number(
        clamp((top - clientEffective.y) / Math.max(1, clientEffective.height), 0, 0.9).toFixed(4)
      )
      void window.hexbuddy.savePrefs({ hudChampBriefPos: { x, y } })
    },
    [clientEffective, hudUiScale, prefs?.hudChampBriefPos]
  )

  const resetChampBriefPosition = useCallback(() => {
    void window.hexbuddy.savePrefs({ hudChampBriefPos: null })
  }, [])

  const champBriefDrag = useHudDraggable({
    mode: 'canvas',
    stageScale: stageFitScale,
    onCommitCanvasDelta: commitChampBriefDelta,
    onReset: resetChampBriefPosition,
    enterInteractive: session.enterInteractive,
    leaveInteractive: session.leaveInteractive
  })

  const subsetCount = subsetCards?.length ?? 0
  const commitChampSubsetDelta = useCallback(
    (dx: number, dy: number) => {
      const { centerX, anchorBottomY } = computeSubsetCardCompareCoords(
        clientEffective,
        hudUiScale,
        Math.max(2, subsetCount),
        prefs?.hudChampSubsetPos,
        { dx, dy },
        prefs?.hudOffsetX ?? 0,
        prefs?.hudOffsetY ?? 0
      )
      const x = Number(
        clamp((centerX - clientEffective.x) / Math.max(1, clientEffective.width), 0.2, 0.8).toFixed(
          4
        )
      )
      const y = Number(
        clamp(
          (anchorBottomY - clientEffective.y) / Math.max(1, clientEffective.height),
          0.1,
          0.85
        ).toFixed(4)
      )
      void window.hexbuddy.savePrefs({ hudChampSubsetPos: { x, y } })
    },
    [
      clientEffective,
      hudUiScale,
      prefs?.hudChampSubsetPos,
      prefs?.hudOffsetX,
      prefs?.hudOffsetY,
      subsetCount
    ]
  )

  const resetChampSubsetPosition = useCallback(() => {
    void window.hexbuddy.savePrefs({ hudChampSubsetPos: null })
  }, [])

  const champSubsetDrag = useHudDraggable({
    mode: 'canvas',
    stageScale: stageFitScale,
    onCommitCanvasDelta: commitChampSubsetDelta,
    onReset: resetChampSubsetPosition,
    enterInteractive: session.enterInteractive,
    leaveInteractive: session.leaveInteractive
  })

  const commitChampActionPanelDelta = useCallback(
    (dx: number, dy: number) => {
      const { left, top } = computeChampSelectActionPanelCoords(
        clientEffective,
        hudUiScale,
        prefs?.hudChampActionPanelPos,
        { dx, dy }
      )
      const x = Number(
        clamp((left - clientEffective.x) / Math.max(1, clientEffective.width), 0, 0.9).toFixed(4)
      )
      const y = Number(
        clamp((top - clientEffective.y) / Math.max(1, clientEffective.height), 0, 0.9).toFixed(4)
      )
      void window.hexbuddy.savePrefs({ hudChampActionPanelPos: { x, y } })
    },
    [clientEffective, hudUiScale, prefs?.hudChampActionPanelPos]
  )

  const resetChampActionPanelPosition = useCallback(() => {
    void window.hexbuddy.savePrefs({ hudChampActionPanelPos: null })
  }, [])

  const champActionPanelDrag = useHudDraggable({
    mode: 'canvas',
    stageScale: stageFitScale,
    onCommitCanvasDelta: commitChampActionPanelDelta,
    onReset: resetChampActionPanelPosition,
    enterInteractive: session.enterInteractive,
    leaveInteractive: session.leaveInteractive
  })

  if (!gameState)
    return (
      <HudBootstrapFallback
        message={session.hudBootstrapError ?? session.actionError}
        onRetry={session.retryHudBootstrap}
        onOpenMain={() => {
          void window.hexbuddy.showMainWindow()
        }}
        onHideHud={() => {
          session.leaveInteractive()
          void window.hexbuddy.toggleMiniOverlay(false)
        }}
      />
    )
  const restriction = modeRestriction(gameState)
  if (restriction)
    return (
      <div className="pointer-events-none fixed inset-0 text-xs text-[#AEBCD0]">
        <div
          role="status"
          data-hud-interactive="1"
          onMouseEnter={session.enterInteractive}
          onMouseLeave={session.leaveInteractive}
          className="pointer-events-auto absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-[#0B1424]/95 border border-white/15 pl-3 pr-1.5 py-1 flex items-center gap-1.5"
        >
          <span>{restriction}</span>
          {gameState.connectionMode === 'lcu-champ-select' && (
            <button
              type="button"
              disabled={session.champSelectRefreshBusy}
              className="text-[#E2C992] px-2 cursor-pointer disabled:opacity-50"
              onClick={() => {
                void session.handleChampSelectRefresh()
              }}
            >
              {session.champSelectRefreshBusy ? '刷新中…' : '刷新选人 HUD'}
            </button>
          )}
          {(gameState.connectionMode === 'live-in-game' ||
            gameState.connectionMode === 'lcu-champ-select') &&
            gameState.modeSupport?.status === 'unknown' && (
              <button
                type="button"
                disabled={session.modeConfirmBusy}
                className="text-amber-200 px-2 cursor-pointer disabled:opacity-50"
                onClick={() => {
                  void session.handleConfirmMayhemMode()
                }}
              >
                本局确认海克斯模式
              </button>
            )}
          {session.actionError && (
            <span role="alert" className="text-rose-200">
              {session.actionError}
            </span>
          )}
          <button
            type="button"
            data-hud-role="restriction-close"
            onClick={() => {
              session.leaveInteractive()
              void window.hexbuddy.toggleMiniOverlay(false)
            }}
            title="隐藏 HUD"
            aria-label="隐藏 HUD"
            className="p-0.5 rounded-full hover:bg-white/15 text-[#94A3B8] hover:text-white cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>
    )

  const hasThreePick = hasActiveAugmentOffer(gameState)

  const enableBenchBadges = prefs?.enableBenchBadges ?? true
  const enableThreePickBadges = prefs?.enableThreePickBadges ?? true
  const enableFountainStrip = prefs?.enableFountainStrip ?? true
  const opacityMode: OverlayOpacityMode = prefs?.overlayOpacity || 'solid'
  const densityMode: HudDensityMode = prefs?.hudDensity || 'compact'
  const badgeAtBottom = prefs?.badgePosition === 'bottom'
  const offsetX = prefs?.hudOffsetX ?? 0
  const offsetY = prefs?.hudOffsetY ?? 0

  const canShowShoppingDrawer =
    enableFountainStrip &&
    !isChampSelect &&
    (gameState.connectionMode === 'live-in-game' || isSimulator)
  const showShoppingDrawer = shouldShowShoppingDrawer(
    gameState,
    session.drawerPreference,
    enableFountainStrip
  )
  const handleToggleShoppingDrawer = (): void => session.setShoppingDrawerOpen(!showShoppingDrawer)

  const offerCardCount: 2 | 3 | 4 =
    gameState.cardSlots[0]?.totalSlots ??
    (gameState.cardSlots.length >= 4 || gameState.cardSlots.some((s) => s.slotIndex >= 3)
      ? 4
      : gameState.cardSlots.length === 2
        ? 2
        : 3)
  const cardBoxes = computeGameAugmentCardBoxesForCount(
    viewportW,
    viewportH,
    offerCardCount,
    offsetX,
    offsetY
  )

  const topBarCenterX = isCompactWindow
    ? Math.round(viewportW / 2)
    : isChampSelect
      ? Math.round(
          clamp(
            baseTopBarCenterX + topBarDrag.canvasOffset.dx,
            clientEffective.x + 48,
            Math.max(clientEffective.x + 48, clientEffective.x + clientEffective.width - 48)
          )
        )
      : Math.round(
          clamp(baseTopBarCenterX + topBarDrag.canvasOffset.dx, 48, Math.max(48, viewportW - 48))
        )
  const topBarTopPx = isCompactWindow
    ? 8
    : isChampSelect
      ? Math.round(
          clamp(
            baseTopBarTopPx + topBarDrag.canvasOffset.dy,
            clientEffective.y + 4,
            Math.max(clientEffective.y + 4, clientEffective.y + clientEffective.height - 36)
          )
        )
      : Math.round(
          clamp(baseTopBarTopPx + topBarDrag.canvasOffset.dy, 4, Math.max(4, viewportH - 36))
        )

  return (
    <div
      className={`hud-crisp-text w-screen h-screen pointer-events-none relative overflow-hidden select-none text-xs ${
        isSimulator ? 'bg-[#04070E]/88 backdrop-blur-[2px]' : 'bg-transparent'
      }`}
    >
      <div
        style={
          isSimulator && (activePreset || customScreenshot)
            ? {
                width: `${viewportW}px`,
                height: `${viewportH}px`,
                left: '50%',
                top: 'calc(50% - 46px)',
                transform: `translate(-50%, -50%) scale(${stageFitScale})`,
                transformOrigin: 'center center'
              }
            : {
                width: `${viewportW}px`,
                height: `${viewportH}px`,
                left: 0,
                top: 0
              }
        }
        className={`absolute overflow-hidden ${
          isSimulator
            ? 'bg-[#070E1A] shadow-[0_0_60px_rgba(0,0,0,0.85)] ring-2 ring-[#C8AA6E]/45 rounded-sm'
            : ''
        }`}
      >
        {isSimulator && (
          <HudSimulatorUnderlay
            viewportW={viewportW}
            viewportH={viewportH}
            hudUiScale={hudUiScale}
            offsetX={offsetX}
            offsetY={offsetY}
            isChampSelect={isChampSelect}
            hasThreePick={hasThreePick}
            showWireframe={showWireframe}
            showSlotRefresh={showSlotRefresh}
            customScreenshot={customScreenshot}
            clientEffective={clientEffective}
            cardBoxes={cardBoxes}
            gameState={gameState}
            heroes={heroes}
            augments={augments}
            benchList={benchList}
            enterInteractive={session.enterInteractive}
            leaveInteractive={session.leaveInteractive}
          />
        )}

        <HudTopControlBar
          currentHero={session.heroId ? heroes[session.heroId] : undefined}
          gameState={gameState}
          augments={augments}
          items={items}
          advice={advice}
          isChampSelect={isChampSelect}
          isSimulator={isSimulator}
          canShowShoppingDrawer={canShowShoppingDrawer}
          showShoppingDrawer={showShoppingDrawer}
          onToggleShoppingDrawer={handleToggleShoppingDrawer}
          hoveredBar={session.hoveredBar}
          topBarCenterX={topBarCenterX}
          topBarTopPx={topBarTopPx}
          hudUiScale={hudUiScale}
          opacityMode={opacityMode}
          ocrBusy={session.ocrBusy}
          onManualOcr={session.handleManualOcr}
          champSelectRefreshBusy={session.champSelectRefreshBusy}
          onChampSelectRefresh={() => {
            void session.handleChampSelectRefresh()
          }}
          actionError={session.actionError}
          maxPanelHeight={Math.max(140, viewportH / hudUiScale - 76)}
          dragHandleProps={topBarDrag.dragHandleProps}
          dragging={topBarDrag.dragging}
          enterInteractive={session.enterInteractive}
          leaveInteractive={session.leaveInteractive}
        />

        <HudSpatialBadgesLayer
          isChampSelect={isChampSelect}
          enableBenchBadges={enableBenchBadges}
          hasThreePick={hasThreePick}
          enableThreePickBadges={enableThreePickBadges}
          benchList={benchList}
          subsetCards={subsetCards}
          heroes={heroes}
          augments={augments}
          gameState={gameState}
          advice={advice}
          viewportW={viewportW}
          viewportH={viewportH}
          offsetX={offsetX}
          offsetY={offsetY}
          userHudScale={userHudScale}
          hudUiScale={hudUiScale}
          badgeAtBottom={badgeAtBottom}
          opacityMode={opacityMode}
          densityMode={densityMode}
          clientEffective={clientEffective}
          cardBoxes={cardBoxes}
          useMeasuredCardCenters={!isSimulator || Boolean(customScreenshot)}
          champBriefPos={prefs?.hudChampBriefPos}
          champBriefDragOffset={champBriefDrag.canvasOffset}
          champBriefDragHandleProps={champBriefDrag.dragHandleProps}
          champBriefDragging={champBriefDrag.dragging}
          champSubsetPos={prefs?.hudChampSubsetPos}
          champSubsetDragOffset={champSubsetDrag.canvasOffset}
          champSubsetDragHandleProps={champSubsetDrag.dragHandleProps}
          champSubsetDragging={champSubsetDrag.dragging}
          experimentalPrefs={prefs?.experimentalClientWrite}
          simulatorActionPanelPreview={isSimulator && isChampSelect && simActionPanelPreview}
          champActionPanelPos={prefs?.hudChampActionPanelPos}
          champActionPanelDragOffset={champActionPanelDrag.canvasOffset}
          champActionPanelDragHandleProps={champActionPanelDrag.dragHandleProps}
          champActionPanelDragging={champActionPanelDrag.dragging}
          expBusyHeroId={session.expBusyHeroId}
          expPrepBusy={session.expPrepBusy}
          expFeedback={session.expFeedback}
          onManualBenchSwap={(id) => {
            void session.handleManualBenchSwap(id)
          }}
          onStartBenchSnipe={(id, kind) => {
            void session.handleStartBenchSnipe(id, kind)
          }}
          onCancelBenchSnipe={() => {
            void session.handleCancelBenchSnipe()
          }}
          onApplyRecommendedSpells={() => {
            void session.handleApplyRecommendedSpells()
          }}
          onSyncHeroItemSets={() => {
            void session.handleSyncHeroItemSets()
          }}
          onRescan={() => {
            void session.handleManualOcr()
          }}
          enterInteractive={session.enterInteractive}
          leaveInteractive={session.leaveInteractive}
        />
      </div>

      {isSimulator && (
        <HudSimulatorDock
          gameState={gameState}
          heroes={heroes}
          isChampSelect={isChampSelect}
          hostSize={hostSize}
          simPresetId={session.simPresetId}
          setSimPresetId={session.setSimPresetId}
          showSlotRefresh={showSlotRefresh}
          setShowSlotRefresh={setShowSlotRefresh}
          simActionPanelPreview={simActionPanelPreview}
          setSimActionPanelPreview={setSimActionPanelPreview}
          hudScale={userHudScale}
          showWireframe={showWireframe}
          setShowWireframe={setShowWireframe}
          customScreenshot={customScreenshot}
          setCustomScreenshot={setCustomScreenshot}
          setOcrBusy={session.setOcrBusy}
          offsetX={offsetX}
          offsetY={offsetY}
          enterInteractive={session.enterInteractive}
          leaveInteractive={session.leaveInteractive}
        />
      )}
    </div>
  )
}
