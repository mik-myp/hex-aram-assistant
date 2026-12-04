import React from 'react'
import type { ArchetypeCard, AugmentMeta } from '@shared/types'

export function HeroArchetypeStrip({ archetypes, augments }: {
  archetypes: ArchetypeCard[]; augments: Record<string, AugmentMeta>
}) {
  if (!archetypes.length) return null
  return <div aria-label="单核弹性流派" className="shrink-0 border-b border-[#C8AA6E]/20 px-5 py-2 space-y-1">
    {archetypes.map(card => <div key={card.id} className="text-[11px] text-muted-foreground" title={card.itemPivotTip}>
      <span className="text-secondary-foreground">{card.title}</span> · 单核启动卡（任一）：
      {(card.starterAugmentIds ?? card.coreAugmentIds).map(id => augments[id]?.name ?? id).join(' / ')}
      {' · 优选词条：'}{card.flexTagPool?.join(' / ') || '英雄适配属性'}
      {' · 抽歪退路：'}{card.pivotFallbackTip ?? '沿用英雄常规核心，不硬赌。'}
    </div>)}
  </div>
}
