import React from 'react'
import { BookOpen, Camera, ChevronDown, ChevronUp, Loader2, X } from 'lucide-react'
import type { AugmentMeta, GameLiveState, HeroMeta, ItemMeta, OverlayOpacityMode, TacticalAdvice } from '@shared/types'
import { shopItemSearchLabel } from '@shared/shopSearch'
import { resolveTopPillSurface } from '../hudConstants'
import { HudFountainRoadmap } from './HudFountainRoadmap'
import { hasActiveAugmentOffer } from '../hudPresentation'
import { HudAugmentConfirmationBar, HudPickedAugmentsStrip } from './HudPickedAugmentsStrip'

interface HudTopControlBarProps {
  currentHero?: HeroMeta
  gameState: GameLiveState
  augments: Record<string, AugmentMeta>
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
  actionError: string | null
  copiedItemTip: string | null
  enterInteractive: () => void
  leaveInteractive: () => void
  onCopyShopItemName: (name: string) => void
}

export const HudTopControlBar: React.FC<HudTopControlBarProps> = ({
  currentHero, gameState, augments, items, advice, isChampSelect, isSimulator,
  canShowShoppingDrawer, showShoppingDrawer, onToggleShoppingDrawer, hoveredBar, topBarCenterX, topBarTopPx,
  hudUiScale, maxPanelHeight, opacityMode, ocrBusy, onManualOcr, actionError, copiedItemTip,
  enterInteractive, leaveInteractive, onCopyShopItemName
}) => {
  const blocked = hasActiveAugmentOffer(gameState)
  const nextStep = advice?.immediateNextItem || advice?.dynamicBuildPlan.find((step) => !step.owned)
  const nextItem = nextStep ? items[nextStep.itemId] : null
  const fountainPlan = advice?.fountainShopping
  const fountainTarget = fountainPlan ? items[fountainPlan.targetItemId] : undefined
  const fountainComponent = fountainPlan?.recommendedComponents[0]
  const fountainComponentItem = fountainComponent ? items[fountainComponent.itemId] : undefined
  const showShoppingControls = canShowShoppingDrawer && !isChampSelect && Boolean(advice) && !blocked
  const containerStyle = blocked
    ? { right: 12, top: topBarTopPx,
        transform: `scale(${hudUiScale})`, transformOrigin: 'top right' }
    : { left: topBarCenterX, top: topBarTopPx,
        transform: `translateX(-50%) scale(${hudUiScale})`, transformOrigin: 'top center' }
  return (
    <div style={containerStyle}
      className={`pointer-events-none absolute z-40 flex flex-col whitespace-nowrap ${blocked ? 'items-end' : 'items-center'}`}>
      <div data-hud-role="top-capsule" data-hud-capture-mask="1" data-hud-interactive="1" onMouseEnter={enterInteractive} onMouseLeave={leaveInteractive}
        className={`pointer-events-auto px-2.5 py-1 rounded-full border flex items-center gap-2 shadow-xl ${
          resolveTopPillSurface(opacityMode, hoveredBar || gameState.isDead || isSimulator || showShoppingDrawer)}`}>
        {currentHero && !blocked && <span className="font-semibold text-[#F0E6D2]">{currentHero.name}</span>}
        {!blocked && gameState.pickedAugmentIds.length > 0 && <HudPickedAugmentsStrip gameState={gameState} augments={augments} />}
        {gameState.isDead && fountainPlan?.canCompleteNow && fountainTarget && showShoppingControls ? (
          <button type="button" onClick={() => onCopyShopItemName(fountainTarget.name)} title="点击复制装备名；商店可输入拼音首字母搜索"
            className="flex items-center gap-1.5 border-l border-white/15 pl-2 text-[10px] text-[#5CF2E5] cursor-pointer hover:text-white">
            <span>下一件</span><img src={fountainTarget.iconUrl} alt="" className="h-5 w-5 rounded" />
            <span>{shopItemSearchLabel(fountainTarget.name)} · 金币够</span>
          </button>
        ) : gameState.isDead && fountainPlan && fountainTarget && fountainComponent && fountainComponentItem && showShoppingControls ? (
          <button type="button" onClick={() => onCopyShopItemName(fountainComponentItem.name)}
            title={`${fountainComponent.reason}；点击复制，商店可输入拼音首字母搜索`}
            className="flex items-center gap-1.5 border-l border-white/15 pl-2 text-[10px] cursor-pointer hover:text-white">
            <span className="text-[#94A3B8]">下一件</span><img src={fountainTarget.iconUrl} alt="" className="h-5 w-5 rounded" />
            <span className="text-[#F0E6D2]">{shopItemSearchLabel(fountainTarget.name)}</span>
            <span className="text-[#94A3B8]">差{fountainPlan.targetGoldRemaining}金 → 先买</span>
            <img src={fountainComponentItem.iconUrl} alt="" className="h-5 w-5 rounded" />
            <span className="text-[#5CF2E5]">{shopItemSearchLabel(fountainComponentItem.name)}</span>
          </button>
        ) : nextItem && nextStep && showShoppingControls && (
          <button type="button" onClick={() => onCopyShopItemName(nextItem.name)}
            title={`${nextStep.reason}；点击复制，商店可输入拼音首字母搜索`}
            className="flex items-center gap-1.5 border-l border-white/15 pl-2 cursor-pointer hover:text-white">
            <span className="text-[10px] text-[#94A3B8]">{gameState.isDead ? '下一件' : '预备'}</span>
            <img src={nextItem.iconUrl} alt="" className="w-5 h-5 rounded" />
            <span className="text-[#F0E6D2]">{shopItemSearchLabel(nextItem.name)}</span>
            {nextStep.sourceTag === '海克斯变阵' && <span className="text-[9px] text-amber-200">海克斯联动</span>}
            {gameState.isDead && <span className={`text-[10px] tabular-nums ${nextStep.affordableNow ? 'text-[#5CF2E5]' : 'text-[#94A3B8]'}`}>
              {nextStep.affordableNow ? '金币够' : `差${nextStep.goldRemaining}金`}</span>}
          </button>
        )}
        <div className={`flex items-center gap-1 ${blocked || (!currentHero && !showShoppingControls) ? '' : 'border-l border-white/15 pl-1.5'}`}>
          {showShoppingControls && <button type="button" onClick={onToggleShoppingDrawer}
            aria-label={showShoppingDrawer ? '收起出装' : '展开出装'} title={showShoppingDrawer ? '收起出装' : '展开简要出装'}
            className="px-1.5 py-0.5 rounded-full hover:bg-white/15 text-[#CBD5E1] flex items-center gap-0.5 cursor-pointer">
            {showShoppingDrawer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}出装
          </button>}
          <button type="button" onClick={onManualOcr} disabled={ocrBusy} title="重新识别卡片" aria-label="重新识别卡片"
            className="p-1 rounded-full hover:bg-white/10 text-[#0AC8B9] cursor-pointer disabled:opacity-50">
            {ocrBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
          </button>
          <button type="button" onClick={() => window.hexbuddy.showMainWindow()} title="打开完整攻略与设置" aria-label="打开完整攻略与设置"
            className="p-1 rounded-full hover:bg-white/10 text-[#C8C1B2] cursor-pointer"><BookOpen className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => { leaveInteractive(); void window.hexbuddy.toggleMiniOverlay(false) }} title="隐藏 HUD" aria-label="隐藏 HUD"
            className="p-1 rounded-full hover:bg-white/10 text-[#94A3B8] cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      </div>
      {!blocked && gameState.pendingAugmentConfirmation && <HudAugmentConfirmationBar gameState={gameState} augments={augments}
        enterInteractive={enterInteractive} leaveInteractive={leaveInteractive} />}
      {copiedItemTip && !blocked && <div role="status" data-hud-capture-mask="1"
        className="mt-1 rounded bg-[#0B1E2D]/95 px-2 py-1 text-[10px] text-[#5CF2E5]">{copiedItemTip}</div>}
      {actionError && <div role="alert" className="mt-1 rounded bg-[#240B15]/95 px-2 py-1 text-[10px] text-rose-200">{actionError}</div>}
      {showShoppingDrawer && !isChampSelect && advice && !blocked && (
        <HudFountainRoadmap advice={advice} items={items} opacityMode={opacityMode}
          gameState={gameState} augments={augments}
          maxHeight={maxPanelHeight}
          enterInteractive={enterInteractive} leaveInteractive={leaveInteractive}
          onCopyShopItemName={onCopyShopItemName} />
      )}
    </div>
  )
}
