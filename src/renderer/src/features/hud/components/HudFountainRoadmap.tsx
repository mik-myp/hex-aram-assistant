import React, { useRef, useState } from 'react'
import type {
  AugmentMeta,
  GameLiveState,
  ItemMeta,
  OverlayOpacityMode,
  TacticalAdvice
} from '@shared/types'
import { inventoryHasItem, visibleHudRoutes } from '@shared/hudAdviceProjection'
import { resolveFountainSurface } from '../hudConstants'
import { HudFountainItemStrip } from './HudFountainItemStrip'

interface HudFountainRoadmapProps {
  advice: TacticalAdvice
  items: Record<string, ItemMeta>
  currentItemIds?: readonly string[]
  augments?: Record<string, AugmentMeta>
  pickedAugmentIds?: readonly string[]
  removedAugment?: GameLiveState['removedAugment']
  pendingConfirmation?: GameLiveState['pendingAugmentConfirmation']
  opacityMode: OverlayOpacityMode
  maxHeight: number
  enterInteractive: () => void
  leaveInteractive: () => void
}

export const HudFountainRoadmap: React.FC<HudFountainRoadmapProps> = ({
  advice,
  items,
  currentItemIds,
  augments,
  pickedAugmentIds,
  removedAugment,
  pendingConfirmation,
  opacityMode,
  maxHeight,
  enterInteractive,
  leaveInteractive
}) => {
  const [routeError, setRouteError] = useState('')
  const [changingRoute, setChangingRoute] = useState(false)
  const routeLock = useRef(false)
  const routes = visibleHudRoutes(advice)
  const tags: { label: string; reason: string }[] = advice.dynamicBuildPlan
    .filter((step) => !step.owned && ['重伤克制', '打坦穿透', '防秒抗性'].includes(step.sourceTag))
    .map((step) => ({ label: step.sourceTag, reason: step.reason }))
  if ((advice.threatRadar.enemyShieldThreat ?? 0) >= 2) {
    tags.unshift({ label: '留意破盾', reason: '敌方护盾较多' })
  }
  if (advice.anvilFocus?.highlightInFountain) {
    tags.unshift({
      label: `铁砧：${advice.anvilFocus.primary}`,
      reason: `${advice.anvilFocus.reason}；次选${advice.anvilFocus.secondary}；${advice.anvilFocus.avoid ?? ''}`
    })
  }
  const uniqueTags = tags
    .filter((tag, index) => tags.findIndex((other) => other.label === tag.label) === index)
    .slice(0, 3)
  const setRoute = async (id: string | null): Promise<void> => {
    if (routeLock.current) return
    routeLock.current = true
    setChangingRoute(true)
    setRouteError('')
    try {
      await window.hexbuddy.setArchetype(id)
    } catch {
      setRouteError('切换路线失败，请重试')
    } finally {
      routeLock.current = false
      setChangingRoute(false)
    }
  }
  const handleRemoveAugment = async (id: string): Promise<void> => {
    try {
      await window.hexbuddy.removeLiveAugmentPick(id)
    } catch {
      setRouteError('移除已选海克斯失败，请重试')
    }
  }
  const handleUndoRemoveAugment = async (token: string): Promise<void> => {
    try {
      await window.hexbuddy.undoRemovedLiveAugment?.(token)
    } catch {
      setRouteError('撤销删除失败，请重试')
    }
  }
  const handleConfirmPendingAugment = async (id: string, offerId: string): Promise<void> => {
    try {
      await window.hexbuddy.confirmLiveAugmentPick(id, offerId)
    } catch {
      setRouteError('确认海克斯失败，请重试')
    }
  }

  const ownedInventory = currentItemIds ?? []
  const isFullBuild =
    advice.dynamicBuildPlan.length >= 5 &&
    advice.dynamicBuildPlan.every(
      (step) => step.owned || inventoryHasItem(ownedInventory, step.itemId)
    ) &&
    (!advice.recommendedShoe ||
      advice.recommendedShoe.owned ||
      inventoryHasItem(ownedInventory, advice.recommendedShoe.itemId))
  const shoppingPlan = advice.fountainShopping
  const shoppingComponents = (shoppingPlan?.recommendedComponents ?? [])
    .filter((comp) => Boolean(items[comp.itemId]))
    .slice(0, 2)
  const holdSynthesis = Boolean(advice.purchaseNote?.holdSynthesis)
  const needsFreeSlot =
    Boolean(shoppingPlan) &&
    !holdSynthesis &&
    !shoppingPlan!.canCompleteNow &&
    shoppingPlan!.targetGoldRemaining === 0 &&
    shoppingPlan!.freeSlots === 0 &&
    shoppingComponents.length === 0
  const showShoppingBar =
    (isFullBuild && Boolean(advice.anvilFocus)) ||
    needsFreeSlot ||
    (holdSynthesis && shoppingComponents.length === 0) ||
    (Boolean(shoppingPlan) &&
      (shoppingPlan!.canCompleteNow ||
        (shoppingPlan!.targetGoldRemaining > 0 && shoppingComponents.length > 0) ||
        (holdSynthesis && shoppingComponents.length > 0)))

  const visiblePickedAugments = (pickedAugmentIds ?? [])
    .filter((id) => Boolean(augments?.[id]))
    .slice(0, 4)
  const visiblePendingCandidates = pendingConfirmation
    ? pendingConfirmation.candidateIds.filter((id) => Boolean(augments?.[id])).slice(0, 4)
    : []
  const visibleRemovedAugment =
    removedAugment && augments?.[removedAugment.id] ? removedAugment : undefined
  const showAugmentStrip =
    Boolean(augments) &&
    (visiblePickedAugments.length > 0 ||
      visiblePendingCandidates.length > 0 ||
      Boolean(visibleRemovedAugment))

  return (
    <div
      data-hud-role="shopping-panel"
      data-hud-capture-mask="1"
      data-hud-interactive="1"
      onMouseEnter={enterInteractive}
      onMouseLeave={leaveInteractive}
      style={{ maxHeight: Math.min(180, maxHeight) }}
      className={`pointer-events-auto mt-1.5 w-[440px] max-w-[90vw] overflow-y-auto overflow-x-hidden rounded-lg border p-2.5 shadow-xl space-y-1.5 ${resolveFountainSurface(opacityMode)}`}
    >
      <HudFountainItemStrip advice={advice} items={items} currentItemIds={currentItemIds} />
      {showShoppingBar && (
        <div
          data-hud-role="fountain-shopping-bar"
          className="flex min-w-0 items-center gap-1.5 rounded bg-white/[0.04] px-2 py-1 text-[10px]"
        >
          {isFullBuild && advice.anvilFocus ? (
            <span className="truncate font-semibold text-[#5CF2E5]">
              神装已齐 · 购 750金属性铁砧（优选：{advice.anvilFocus.primary}）
            </span>
          ) : needsFreeSlot ? (
            <span className="truncate font-semibold text-amber-200">
              装备栏已满，购买前需腾出一格
            </span>
          ) : holdSynthesis && shoppingComponents.length === 0 && advice.purchaseNote ? (
            <span
              className="truncate font-semibold text-amber-200"
              title={advice.purchaseNote.text}
            >
              {advice.purchaseNote.text}
            </span>
          ) : shoppingPlan?.canCompleteNow ? (
            <span className="truncate font-semibold text-[#5CF2E5]">
              金币充足，可直接合成 {items[shoppingPlan.targetItemId]?.name ?? '下件核心'}
            </span>
          ) : shoppingPlan ? (
            <>
              <span
                className="shrink-0 tabular-nums text-amber-200/90"
                title={advice.purchaseNote?.text}
              >
                {holdSynthesis ? '核验前先买' : `差 ${shoppingPlan.targetGoldRemaining}金 · 先买`}
              </span>
              <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                {shoppingComponents.map((comp, index) => {
                  const compMeta = items[comp.itemId]
                  return (
                    <span
                      key={`${comp.itemId}-${index}`}
                      title={`${comp.name} (${comp.cost}金) · ${comp.reason}`}
                      className="inline-flex min-w-0 items-center gap-1 rounded border border-white/15 bg-black/30 px-1 py-0.5 text-[#F0E6D2]"
                    >
                      {compMeta?.iconUrl && (
                        <img
                          src={compMeta.iconUrl}
                          alt={comp.name}
                          className="h-4 w-4 shrink-0 rounded-sm"
                        />
                      )}
                      <span className="truncate max-w-[76px]">{comp.name}</span>
                    </span>
                  )
                })}
              </div>
            </>
          ) : null}
        </div>
      )}
      <div
        data-hud-role="fountain-key-tags"
        className="flex h-6 min-w-0 items-center gap-1 overflow-hidden text-[9px] text-amber-200"
      >
        {uniqueTags
          .filter((tag) => !advice.fountainRationale || tag.label.startsWith('铁砧'))
          .map((tag) => (
            <span
              key={tag.label}
              title={tag.reason}
              data-hud-role={tag.label.startsWith('铁砧') ? 'stat-anvil-focus' : undefined}
              className="min-w-0 truncate rounded border border-amber-300/30 px-1 py-0.5"
            >
              {tag.label}
            </span>
          ))}
        {advice.fountainRationale ? (
          <span
            data-hud-role="fountain-rationale"
            title={advice.fountainRationale.detail ?? advice.fountainRationale.text}
            className={
              advice.fountainRationale.kind === 'counter'
                ? 'min-w-0 flex-1 truncate text-amber-200'
                : 'min-w-0 flex-1 truncate text-[#5CF2E5]'
            }
          >
            {advice.fountainRationale.text}
          </span>
        ) : (advice.enemyPurchaseNote ?? advice.targetChangeReason) ? (
          <span
            data-hud-role="fountain-shift-note"
            title={advice.enemyPurchaseNote ?? advice.targetChangeReason}
            className="min-w-0 flex-1 truncate text-amber-200"
          >
            {advice.enemyPurchaseNote ?? advice.targetChangeReason}
          </span>
        ) : null}
      </div>
      {advice.fountainRationale &&
        advice.enemyPurchaseNote &&
        advice.enemyPurchaseNote !== advice.fountainRationale.text && (
          <div
            data-hud-role="fountain-enemy-purchase"
            title={advice.enemyPurchaseNote}
            className="truncate rounded bg-amber-400/10 border border-amber-300/25 px-2 py-0.5 text-[9.5px] text-amber-200"
          >
            {advice.enemyPurchaseNote}
          </div>
        )}
      {showAugmentStrip && augments && (
        <div
          data-hud-role="fountain-augment-strip"
          className="flex min-w-0 items-center gap-1.5 overflow-hidden text-[9px] text-slate-300"
        >
          {visiblePickedAugments.length > 0 && (
            <div className="flex shrink-0 items-center gap-1">
              <span className="text-slate-400">已拿</span>
              {visiblePickedAugments.map((id) => {
                const aug = augments[id]
                return (
                  <button
                    key={id}
                    type="button"
                    title={`${aug.name}（点击移除误识）`}
                    onClick={() => void handleRemoveAugment(id)}
                    className="inline-flex items-center gap-0.5 rounded border border-white/15 bg-black/35 px-1 py-0.5 hover:border-rose-400/60 hover:text-rose-200 cursor-pointer"
                  >
                    {aug.iconUrl && (
                      <img src={aug.iconUrl} alt={aug.name} className="h-3.5 w-3.5 rounded-sm" />
                    )}
                    <span className="max-w-[54px] truncate">{aug.name}</span>
                  </button>
                )
              })}
            </div>
          )}
          {visibleRemovedAugment && (
            <button
              type="button"
              data-hud-role="undo-remove-augment"
              title={`撤销删除【${augments[visibleRemovedAugment.id].name}】`}
              onClick={() => void handleUndoRemoveAugment(visibleRemovedAugment.token)}
              className="shrink-0 rounded border border-sky-300/35 bg-sky-500/10 px-1.5 py-0.5 text-sky-100 hover:bg-sky-500/20 cursor-pointer"
            >
              撤销删除 {augments[visibleRemovedAugment.id].name}
            </button>
          )}
          {pendingConfirmation && visiblePendingCandidates.length > 0 && (
            <div className="flex min-w-0 items-center gap-1 overflow-hidden">
              <span className="shrink-0 text-amber-200">补选</span>
              {visiblePendingCandidates.map((id) => {
                const aug = augments[id]
                return (
                  <button
                    key={id}
                    type="button"
                    title={`确认已选【${aug.name}】`}
                    onClick={() =>
                      void handleConfirmPendingAugment(id, pendingConfirmation.offerId)
                    }
                    className="truncate rounded border border-amber-300/35 bg-amber-500/10 px-1 py-0.5 text-amber-100 hover:bg-amber-500/20 cursor-pointer"
                  >
                    {aug.name}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
      {(routes.length > 0 || advice.activeArchetypeId || advice.route.pivotSuggestion) && (
        <div className="flex flex-wrap items-center gap-1 text-[9px]" aria-label="快速切换流派">
          <button
            type="button"
            disabled={changingRoute}
            onClick={() => void setRoute(null)}
            className={`rounded border px-1.5 py-0.5 cursor-pointer ${!advice.activeArchetypeId ? 'border-[#5CF2E5] text-[#5CF2E5]' : 'border-white/15'}`}
          >
            自动
          </button>
          {routes.map((route) => (
            <button
              key={route.id}
              type="button"
              disabled={changingRoute}
              title={route.itemPivotTip}
              onClick={() => void setRoute(route.id)}
              className={`truncate rounded border px-1.5 py-0.5 cursor-pointer ${route.id === advice.activeArchetypeId ? 'border-[#C8AA6E] text-[#E2C992]' : 'border-white/15'}`}
            >
              {route.title}
            </button>
          ))}
          {advice.route.pivotSuggestion &&
            !routes.some((route) => route.id === advice.route.pivotSuggestion!.routeId) && (
              <button
                type="button"
                disabled={changingRoute}
                title={advice.route.pivotSuggestion.reason}
                onClick={() => void setRoute(advice.route.pivotSuggestion!.routeId)}
                className="truncate text-amber-200 cursor-pointer"
              >
                {advice.route.pivotSuggestion.title}
              </button>
            )}
        </div>
      )}
      {routeError && (
        <p role="alert" className="text-[9px] text-rose-200">
          {routeError}
        </p>
      )}
    </div>
  )
}
