import React, { useState } from 'react'
import type { ArchetypeCard, AugmentMeta, ItemMeta } from '@shared/types'

export function HeroArchetypeStrip({ archetypes, augments, items = {} }: {
  archetypes: ArchetypeCard[]
  augments: Record<string, AugmentMeta>
  items?: Record<string, ItemMeta>
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = archetypes.find(card => card.id === selectedId) ?? archetypes[0]
  if (!selected) return null
  return <section aria-label="单核弹性流派" className="space-y-3 text-xs">
    <div aria-label="选择流派" className="flex flex-wrap gap-1.5">
      {archetypes.map(card => <button key={card.id} type="button" aria-pressed={card.id === selected.id}
        onClick={() => setSelectedId(card.id)}
        className={`rounded border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${card.id === selected.id
          ? 'border-primary/50 bg-primary/10 text-secondary-foreground'
          : 'border-border text-muted-foreground hover:bg-white/5 hover:text-foreground'}`}>
        {card.title}{card.badge && <span className="ml-1 opacity-70">· {card.badge}</span>}
      </button>)}
    </div>
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-5 gap-y-2">
      <div className="min-w-0">
        <p className="mb-1.5 text-muted-foreground">单核启动卡 <span className="text-2xs">· 任一张即可，不必凑齐</span></p>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
          {(selected.starterAugmentIds ?? selected.coreAugmentIds).map(id => <span key={id}
            title={augments[id]?.desc} className="inline-flex items-center gap-1.5 text-foreground">
            {augments[id]?.iconUrl && <img src={augments[id].iconUrl} alt="" className="size-5 rounded" />}
            {augments[id]?.name ?? id}
          </span>)}
        </div>
      </div>
      <div className="min-w-0">
        <p className="mb-1.5 text-muted-foreground">装备参考 <span className="text-2xs">· 按实际对局调整</span></p>
        <div className="flex flex-wrap gap-2" title={selected.itemPivotTip}>
          {selected.recommendedItems.map(id => <span key={id}
            title={items[id] ? `${items[id].name}：${items[id].fullDesc || items[id].brief || ''}` : id}
            className="inline-flex items-center gap-1.5 text-foreground">
            {items[id]?.iconUrl && <img src={items[id].iconUrl} alt="" className="size-6 rounded border border-primary/25" />}
            {items[id]?.name ?? id}
          </span>)}
        </div>
      </div>
    </div>
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-white/5 pt-2 text-[11px] leading-relaxed text-muted-foreground">
      <p><span className="text-secondary-foreground">优选词条：</span>{selected.flexTagPool?.join(' / ') || '英雄适配属性'}</p>
      <p><span className="text-secondary-foreground">抽歪退路：</span>{selected.pivotFallbackTip ?? '沿用英雄常规核心，不硬赌。'}</p>
      <span>机制与单卡参考，未验证组合胜率。</span>
    </div>
  </section>
}
