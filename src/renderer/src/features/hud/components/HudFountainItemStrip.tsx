import React from 'react'
import type { ItemMeta, TacticalAdvice } from '@shared/types'
import { shopItemSearchLabel } from '@shared/shopSearch'

interface HudFountainItemStripProps {
  advice: TacticalAdvice
  items: Record<string, ItemMeta>
}

export const HudFountainItemStrip: React.FC<HudFountainItemStripProps> = ({ advice, items }) => {
  const steps = [
    ...(advice.recommendedShoe ? [advice.recommendedShoe] : []),
    ...(advice.dynamicBuildPlan ?? []).slice(0, 5)
  ]

  return (
    <div data-hud-role="fountain-item-strip" className="flex items-center gap-2">
      <div className="flex shrink-0 gap-1">
        {steps.map(step => {
          const item = items[step.itemId]
          if (!item) return null

          const next = !step.owned && step.itemId === advice.immediateNextItem?.itemId
          let emphasis = 'border-white/20'
          if (step.owned) {
            emphasis = 'opacity-45 border-white/15'
          } else if (next) {
            emphasis = 'border-[#5CF2E5]'
          }

          return (
            <span
              key={step.itemId}
              title={`${shopItemSearchLabel(item.name)}；${step.reason}`}
              className={`relative rounded border-2 ${emphasis}`}>
              <img src={item.iconUrl} alt={item.name} className="h-8 w-8 rounded" />
              {step.owned && <span className="absolute bottom-0 right-0 text-xs text-emerald-200">✓</span>}
            </span>
          )
        })}
      </div>
    </div>
  )
}
