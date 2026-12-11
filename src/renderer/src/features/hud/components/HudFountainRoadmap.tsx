import React, { useState } from 'react'
import type { AugmentMeta, GameLiveState, ItemMeta, OverlayOpacityMode, TacticalAdvice } from '@shared/types'
import { resolveFountainSurface } from '../hudConstants'
import { HudFountainBuyNowRow } from './HudFountainBuyNowRow'
import { HudPickedAugmentsStrip } from './HudPickedAugmentsStrip'
import { HudAugmentModeButtons } from './HudAugmentModeButtons'
import { shopItemSearchLabel } from '@shared/shopSearch'

interface HudFountainRoadmapProps {
  advice: TacticalAdvice
  gameState: GameLiveState
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  opacityMode: OverlayOpacityMode
  maxHeight: number
  enterInteractive: () => void
  leaveInteractive: () => void
}

export const HudFountainRoadmap: React.FC<HudFountainRoadmapProps> = ({
  advice, gameState, augments, items, opacityMode, maxHeight, enterInteractive, leaveInteractive
}) => {
  const [routeError, setRouteError] = useState('')
  const [changingRoute, setChangingRoute] = useState(false)
  const pendingItems = advice.dynamicBuildPlan.filter((step) => !step.owned && items[step.itemId])
  const setRoute = async (id: string | null): Promise<void> => {
    if (changingRoute) return
    setChangingRoute(true)
    setRouteError('')
    try { await window.hexbuddy.setArchetype(id) }
    catch { setRouteError('切换路线失败，请重试') }
    finally { setChangingRoute(false) }
  }
  return (
    <div data-hud-role="shopping-panel" data-hud-capture-mask="1" data-hud-interactive="1" onMouseEnter={enterInteractive} onMouseLeave={leaveInteractive}
      style={{ maxHeight }}
      className={`pointer-events-auto mt-1.5 p-2.5 rounded-lg border shadow-xl space-y-2 w-[440px] max-w-[90vw] overflow-y-auto whitespace-normal ${resolveFountainSurface(opacityMode)}`}>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#5CF2E5]">{advice.route.title}</span>
        <span className="text-[#94A3B8]">装备与阵容参考</span>
      </div>
      <HudAugmentModeButtons mode={advice.augmentPreferenceMode ?? 'balanced'} />
      {advice.route.pivotSuggestion && <div className="text-[10px] text-amber-200">
        <button type="button" disabled={changingRoute} title={advice.route.pivotSuggestion.reason}
          className="rounded border border-amber-300/50 px-2 py-1 cursor-pointer"
          onClick={() => void setRoute(advice.route.pivotSuggestion!.routeId)}>{advice.route.pivotSuggestion.title}</button>
        {routeError && <span role="alert">{routeError}</span>}
      </div>}
      <HudFountainBuyNowRow advice={advice} items={items} />
      {advice.anvilFocus?.highlightInFountain && <div data-hud-role="stat-anvil-focus"
        className="min-w-0 rounded border border-[#C8AA6E]/45 bg-[#332A16]/70 px-2 py-1 text-[10px] text-[#E2C992]">
        <p className="truncate" title={`铁砧优先：${advice.anvilFocus.primary} · 次选：${advice.anvilFocus.secondary}`}>
          铁砧优先：{advice.anvilFocus.primary} · 次选：{advice.anvilFocus.secondary}</p>
        {advice.anvilFocus.avoid && <p className="truncate text-amber-200" title={advice.anvilFocus.avoid}>避选：{advice.anvilFocus.avoid}</p>}
        <p className="truncate text-[9px] text-[#AEBCD0]" title={advice.anvilFocus.reason}>{advice.anvilFocus.highlightReason}</p>
      </div>}
      {gameState.pickedAugmentIds.length > 0 && <div className="flex items-center gap-1.5 text-[9px] text-[#94A3B8]">
        <span className="shrink-0">已拿海克斯</span>
        <HudPickedAugmentsStrip gameState={gameState} augments={augments} showNames />
      </div>}
      {advice.availableArchetypes && advice.availableArchetypes.length > 1 && <div className="flex flex-wrap items-center gap-1" aria-label="快速切换流派">
        <button type="button" disabled={changingRoute} onClick={() => void setRoute(null)}
          className={`rounded-full border px-2 py-0.5 text-[9px] cursor-pointer ${!advice.activeArchetypeId ? 'border-[#0AC8B9]/60 text-[#5CF2E5]' : 'border-white/15 text-[#CBD5E1]'}`}>自动</button>
        {advice.availableArchetypes.slice(0, 3).map(route => <button key={route.id} type="button" disabled={changingRoute}
          title={route.itemPivotTip} onClick={() => void setRoute(route.id)}
          className={`max-w-[112px] truncate rounded-full border px-2 py-0.5 text-[9px] cursor-pointer ${route.id === advice.activeArchetypeId ? 'border-[#C8AA6E] text-[#E2C992]' : 'border-white/15 text-[#CBD5E1]'}`}>{route.title}</button>)}
        {routeError && <span role="alert" className="text-[9px] text-rose-200">{routeError}</span>}
      </div>}
      <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[9px] text-[#AEBCD0]" title={advice.threatRadar.damageEstimateBasis}>
        <span>敌方 {Math.round(advice.threatRadar.enemyApRatio * 100)}% 法伤估计 · {advice.threatRadar.enemyTankCount}前排</span>
        {advice.threatRadar.meleeBrawlLobby && <span className="text-amber-200">短手肉搏局</span>}
        {advice.threatRadar.heavyPokeLobby && <span className="text-sky-200">长手消耗局</span>}
        {(advice.threatRadar.enemyHeartsteelCount ?? 0) > 0 && <span>敌{advice.threatRadar.enemyHeartsteelCount}心之钢</span>}
        {(advice.threatRadar.enemyArmorStackers ?? 0) > 0 && <span>{advice.threatRadar.enemyArmorStackers}堆甲</span>}
        {(advice.threatRadar.enemyMrStackers ?? 0) > 0 && <span>{advice.threatRadar.enemyMrStackers}堆魔抗</span>}
        {(advice.threatRadar.enemyHealthStackers ?? 0) > 0 && <span>{advice.threatRadar.enemyHealthStackers}堆血</span>}
        {advice.threatRadar.allyDamageWarning && <span>{advice.threatRadar.allyDamageWarning}</span>}
        {advice.threatRadar.allyAntiHealNames?.[0] && <span>队友{advice.threatRadar.allyAntiHealNames[0]}已出重伤</span>}
        {advice.threatRadar.allyHasNoEngage && <span>我方缺先手</span>}
        {advice.threatRadar.allyFedCarryName && <span>保护我方大核{advice.threatRadar.allyFedCarryName}</span>}
      </div>
      {advice.threatRadar.killerWarning && <p className="text-[9px] text-amber-200">{advice.threatRadar.killerWarning}</p>}
      {advice.route.warning && <p className="text-[10.5px] text-amber-200">{advice.route.warning}</p>}
      {advice.dataScopeNotice && <p className="text-[10px] text-[#AEBCD0]">{advice.dataScopeNotice}</p>}
      <div className="flex items-center gap-2">
        {pendingItems.slice(0, 2).map((step, index) => {
          const item = items[step.itemId]
          return <div key={step.itemId} title={step.reason}
            className={`min-w-0 flex-1 p-1.5 rounded border text-left flex items-center gap-2 ${index === 0 ? 'bg-[#10283B] border-[#0AC8B9]/60' : 'bg-[#121E32] border-white/15'}`}>
            <img src={item.iconUrl} alt="" className="w-7 h-7 rounded" />
            <div className="min-w-0"><div className="text-[9px] text-[#94A3B8]">{step.sourceTag === '海克斯变阵' ? '海克斯联动' : index === 0 ? '优先参考' : '随后考虑'}</div>
              <div className="text-[11px] text-[#F8FAFC] truncate">{shopItemSearchLabel(item.name)}</div></div>
          </div>
        })}
        {pendingItems.length === 0 && <span className="text-[11px] text-[#94A3B8]">当前路线装备已齐</span>}
      </div>
      <details className="border-t border-white/10 pt-1 text-[10.5px] text-[#AEBCD0]">
        <summary className="cursor-pointer text-[#94A3B8]">路线与更多参考</summary>
        <div className="pt-2 space-y-2">
          <p>{advice.route.playstyleTip}</p>
          <p className="text-[10px]">{advice.shopping.reason}</p>
          <div className="flex flex-wrap gap-1">
            <button type="button" disabled={changingRoute} onClick={() => void setRoute(null)}
              className={`px-2 py-1 rounded border cursor-pointer ${!advice.activeArchetypeId ? 'text-[#5CF2E5] border-[#0AC8B9]/60' : 'border-white/15'}`}>自动路线</button>
            {advice.availableArchetypes?.map((route) => <button key={route.id} type="button" disabled={changingRoute}
              title={route.itemPivotTip} onClick={() => void setRoute(route.id)}
              className={`px-2 py-1 rounded border cursor-pointer ${route.id === advice.activeArchetypeId ? 'text-[#E2C992] border-[#C8AA6E]' : 'border-white/15'}`}>{route.title}</button>)}
          </div>
          {routeError && <p role="alert" className="text-rose-200">{routeError}</p>}
          <div className="flex flex-wrap gap-1">
            {[...(advice.recommendedShoe && !advice.recommendedShoe.owned ? [advice.recommendedShoe] : []), ...pendingItems.slice(2)]
              .map((step) => items[step.itemId] && <span key={step.itemId} title={step.reason}
                className="px-2 py-1 rounded border border-white/15">{shopItemSearchLabel(items[step.itemId].name)}</span>)}
          </div>
          {advice.counterItemIds.filter(counter => items[counter.itemId] && !pendingItems.some(step => step.itemId === counter.itemId)).length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[9px] text-[#94A3B8]">后续克制参考</span>
              {advice.counterItemIds.filter(counter => items[counter.itemId] && !pendingItems.some(step => step.itemId === counter.itemId))
                .map(counter => <span key={counter.itemId} title={counter.reason}
                  className="px-1.5 py-0.5 rounded border border-white/15">{shopItemSearchLabel(items[counter.itemId].name)}</span>)}
            </div>
          )}
          {advice.anvilFocus && !advice.anvilFocus.highlightInFountain && <div>
            <p title={advice.anvilFocus.reason}>铁砧优先 {advice.anvilFocus.primary} · 次选 {advice.anvilFocus.secondary}</p>
            {advice.anvilFocus.avoid && <p className="text-amber-200">避选：{advice.anvilFocus.avoid}</p>}
          </div>}
          {advice.playstyleTips.map((tip) => <p key={tip}>{tip}</p>)}
        </div>
      </details>
    </div>
  )
}
