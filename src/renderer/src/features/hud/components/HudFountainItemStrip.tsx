import React from 'react'
import type { ItemMeta, TacticalAdvice } from '@shared/types'
import { inventoryHasItem, nextBuildStep } from '@shared/hudAdviceProjection'
import { shopItemSearchLabel } from '@shared/shopSearch'

interface HudFountainItemStripProps {
  advice: TacticalAdvice
  items: Record<string, ItemMeta>
  currentItemIds?: readonly string[]
}

export const HudFountainItemStrip: React.FC<HudFountainItemStripProps> = ({
  advice,
  items,
  currentItemIds = []
}) => {
  const nextStep = nextBuildStep(advice, currentItemIds, items)
  const nextItem = nextStep ? items[nextStep.itemId] : undefined
  const remainingPlanSteps = advice.dynamicBuildPlan
    .filter((step) => step.itemId !== nextStep?.itemId && Boolean(items[step.itemId]))
    .map((step) =>
      !step.owned && inventoryHasItem(currentItemIds, step.itemId) ? { ...step, owned: true } : step
    )
  // Always prioritize unowned future items + shoe so late-game owned items never crowd out
  // route differences when switching styles.
  const unownedPlanSteps = remainingPlanSteps.filter((step) => !step.owned)
  const ownedPlanSteps = remainingPlanSteps.filter((step) => step.owned)
  const shoeStep =
    advice.recommendedShoe && advice.recommendedShoe.itemId !== nextStep?.itemId
      ? [advice.recommendedShoe]
      : []
  const routeSteps = [...shoeStep, ...unownedPlanSteps, ...ownedPlanSteps]

  const visibleRouteSteps = nextStep ? routeSteps.slice(0, 5) : routeSteps.slice(0, 6)

  return (
    <div
      data-hud-role="fountain-item-strip"
      className="flex min-w-0 items-center gap-2 overflow-hidden"
    >
      {nextStep && nextItem && (
        <div
          data-hud-role="fountain-next-item"
          title={nextStep.reason}
          className="flex min-w-0 shrink items-center gap-1.5 rounded border-2 border-[#5CF2E5] px-1 text-[#5CF2E5]"
        >
          <img src={nextItem.iconUrl} alt={nextItem.name} className="h-7 w-7 shrink-0 rounded" />
          <span className="truncate text-[11px] font-semibold">下件：{nextItem.name}</span>
        </div>
      )}
      <div
        data-hud-role="fountain-route-icons"
        className="flex min-w-0 shrink-0 items-center gap-1 overflow-hidden"
      >
        {visibleRouteSteps.map((step) => {
          const item = items[step.itemId]
          if (!item) return null

          let emphasis = 'border-white/20'
          if (step.owned) {
            emphasis = 'opacity-45 border-white/15'
          }

          return (
            <span
              key={step.itemId}
              data-item-id={step.itemId}
              title={`${shopItemSearchLabel(item.name)}；${step.reason}`}
              className={`relative shrink-0 rounded border-2 ${emphasis}`}
            >
              <img src={item.iconUrl} alt={item.name} className="h-7 w-7 rounded" />
              {step.owned && (
                <span className="absolute bottom-0 right-0 text-xs text-emerald-200">✓</span>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}
