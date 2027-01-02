import React from 'react'
import {
  BookOpen,
  Camera,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Loader2,
  RefreshCw,
  X
} from 'lucide-react'
import type {
  AugmentMeta,
  GameLiveState,
  HeroMeta,
  ItemMeta,
  OverlayOpacityMode,
  TacticalAdvice
} from '@shared/types'
import { nextBuildStep } from '@shared/hudAdviceProjection'
import { shopItemSearchLabel } from '@shared/shopSearch'
import { resolveTopPillSurface } from '../hudConstants'
import { HudFountainRoadmap } from './HudFountainRoadmap'
import { hasActiveAugmentOffer } from '../hudPresentation'
import type { HudDragHandleProps } from '../useHudDraggable'

interface HudTopControlBarProps {
  currentHero?: HeroMeta
  gameState: GameLiveState
  augments?: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  advice: TacticalAdvice | null
  isChampSelect: boolean
  isSimulator: boolean
  canShowShoppingDrawer: boolean
  showShoppingDrawer: boolean
  onToggleShoppingDrawer: () => void
  hoveredBar: boolean
  topBarCenterX: number
  topBarTopPx: number
  hudUiScale: number
  maxPanelHeight: number
  opacityMode: OverlayOpacityMode
  ocrBusy: boolean
  onManualOcr: () => void
  champSelectRefreshBusy?: boolean
  onChampSelectRefresh?: () => void
  actionError: string | null
  dragHandleProps?: HudDragHandleProps
  dragging?: boolean
  enterInteractive: () => void
  leaveInteractive: () => void
}

export const HudTopControlBar: React.FC<HudTopControlBarProps> = ({
  currentHero,
  gameState,
  augments,
  items,
  advice,
  isChampSelect,
  isSimulator,
  canShowShoppingDrawer,
  showShoppingDrawer,
  onToggleShoppingDrawer,
  hoveredBar,
  topBarCenterX,
  topBarTopPx,
  hudUiScale,
  maxPanelHeight,
  opacityMode,
  ocrBusy,
  onManualOcr,
  actionError,
  champSelectRefreshBusy = false,
  onChampSelectRefresh = () => {},
  dragHandleProps,
  dragging = false,
  enterInteractive,
  leaveInteractive
}) => {
  const blocked = hasActiveAugmentOffer(gameState)
  const nextStep = nextBuildStep(advice, gameState.currentItemIds, items)
  const nextItem = nextStep ? items[nextStep.itemId] : null
  const showShoppingControls =
    canShowShoppingDrawer && !isChampSelect && Boolean(advice) && !blocked
  const containerStyle = blocked
    ? {
        right: 12,
        top: topBarTopPx,
        transform: `scale(${hudUiScale})`,
        transformOrigin: 'top right'
      }
    : {
        left: topBarCenterX,
        top: topBarTopPx,
        transform: `translateX(-50%) scale(${hudUiScale})`,
        transformOrigin: 'top center'
      }
  return (
    <div
      style={containerStyle}
      className={`pointer-events-none absolute z-40 flex flex-col whitespace-nowrap ${blocked ? 'items-end' : 'items-center'}`}
    >
      <div
        data-hud-role="top-capsule"
        data-hud-capture-mask="1"
        data-hud-interactive="1"
        onMouseEnter={enterInteractive}
        onMouseLeave={leaveInteractive}
        className={`pointer-events-auto px-2.5 py-1 rounded-full border flex items-center gap-2 shadow-xl ${resolveTopPillSurface(
          opacityMode,
          hoveredBar || dragging || gameState.isDead || isSimulator || showShoppingDrawer
        )}`}
      >
        {!blocked && dragHandleProps && (
          <button
            type="button"
            data-hud-drag-handle="top-capsule"
            aria-label="拖动调整顶部浮窗位置（双击回正）"
            title="拖动调整位置（双击回正）"
            className={`-ml-1 inline-flex items-center justify-center rounded-full p-0.5 text-[#94A3B8] hover:bg-white/10 hover:text-[#E2C992] touch-none ${
              dragging ? 'cursor-grabbing text-[#E2C992]' : 'cursor-grab'
            }`}
            {...dragHandleProps}
          >
            <GripVertical className="w-3 h-3" />
          </button>
        )}
        {currentHero && !blocked && (
          <span className="font-semibold text-[#F0E6D2]">{currentHero.name}</span>
        )}
        {nextItem && nextStep && showShoppingControls && (
          <div
            title={`${nextStep.reason}；商店可输入拼音首字母搜索`}
            className="flex items-center gap-1.5 border-l border-white/15 pl-2"
          >
            <span className="text-[10px] text-[#94A3B8]">
              {gameState.isDead ? '下一件' : '预备'}
            </span>
            <img src={nextItem.iconUrl} alt="" className="w-5 h-5 rounded" />
            <span className="text-[#F0E6D2]">{shopItemSearchLabel(nextItem.name)}</span>
            {nextStep.sourceTag === '海克斯变阵' && (
              <span className="text-[9px] text-amber-200">海克斯联动</span>
            )}
          </div>
        )}
        <div
          className={`flex items-center gap-1 ${blocked || (!currentHero && !showShoppingControls) ? '' : 'border-l border-white/15 pl-1.5'}`}
        >
          {isChampSelect && !isSimulator && (
            <button
              type="button"
              onClick={onChampSelectRefresh}
              disabled={champSelectRefreshBusy}
              title="立即重新读取选人状态并显示原位 HUD"
              aria-label="刷新选人 HUD"
              className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[#E2C992] hover:bg-white/10 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={champSelectRefreshBusy ? 'w-3 h-3 animate-spin' : 'w-3 h-3'} />
              <span>刷新选人 HUD</span>
            </button>
          )}
          {showShoppingControls && (
            <button
              type="button"
              onClick={onToggleShoppingDrawer}
              aria-label={showShoppingDrawer ? '收起出装' : '展开出装'}
              title={showShoppingDrawer ? '收起出装' : '展开简要出装'}
              className="px-1.5 py-0.5 rounded-full hover:bg-white/15 text-[#CBD5E1] flex items-center gap-0.5 cursor-pointer"
            >
              {showShoppingDrawer ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
              出装
            </button>
          )}
          {!isChampSelect && (
            <button
              type="button"
              onClick={onManualOcr}
              disabled={ocrBusy}
              title="重新识别卡片"
              aria-label="重新识别卡片"
              className="p-1 rounded-full hover:bg-white/10 text-[#0AC8B9]/85 hover:text-[#0AC8B9] transition-opacity cursor-pointer disabled:opacity-50"
            >
              {ocrBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {!isChampSelect && <span aria-hidden="true" className="mx-0.5 h-3 w-px bg-white/12" />}
          <button
            type="button"
            onClick={() => {
              leaveInteractive()
              void window.hexbuddy.showMainWindow()
            }}
            title="打开完整攻略与设置"
            aria-label="打开完整攻略与设置"
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full hover:bg-white/10 text-[#C8C1B2]/80 hover:text-[#F0E6D2] transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="text-[10.5px]">攻略</span>
          </button>
          <button
            type="button"
            onClick={() => {
              leaveInteractive()
              void window.hexbuddy.toggleMiniOverlay(false)
            }}
            title="隐藏 HUD"
            aria-label="隐藏 HUD"
            className="p-1 rounded-full hover:bg-white/10 text-[#94A3B8]/75 hover:text-[#E2E8F0] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      {actionError && (
        <div
          role="alert"
          className="mt-1 rounded bg-[#240B15]/95 px-2 py-1 text-[10px] text-rose-200"
        >
          {actionError}
        </div>
      )}
      {showShoppingDrawer && !isChampSelect && advice && !blocked && (
        <HudFountainRoadmap
          advice={advice}
          items={items}
          currentItemIds={gameState.currentItemIds}
          augments={augments}
          pickedAugmentIds={gameState.pickedAugmentIds}
          removedAugment={gameState.removedAugment}
          pendingConfirmation={gameState.pendingAugmentConfirmation}
          opacityMode={opacityMode}
          maxHeight={maxPanelHeight}
          enterInteractive={enterInteractive}
          leaveInteractive={leaveInteractive}
        />
      )}
    </div>
  )
}
