import React, { useState } from 'react'
import type { AugmentMeta, AugmentPivotBuild, ItemMeta } from '@shared/types'

interface Props {
  pivots: AugmentPivotBuild[]
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
}

export function HeroPivotBuilds({ pivots, augments, items }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const available = pivots.filter(pivot => augments[pivot.augmentId] && pivot.items.length > 0)
  const selected = available.find(pivot => pivot.augmentId === selectedId) ?? available[0]
  if (!selected) return null
  return <section aria-label="特定海克斯变阵首件" className="space-y-2.5 text-xs">
    <div aria-label="选择变阵海克斯" className="flex flex-wrap gap-1.5">
      {available.map(pivot => <button key={pivot.augmentId} type="button"
        aria-pressed={pivot.augmentId === selected.augmentId}
        title={augments[pivot.augmentId].desc} onClick={() => setSelectedId(pivot.augmentId)}
        className={`inline-flex items-center gap-1.5 rounded border px-2 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${pivot.augmentId === selected.augmentId
          ? 'border-accent/40 bg-accent/10 text-foreground'
          : 'border-border text-muted-foreground hover:bg-white/5 hover:text-foreground'}`}>
        {augments[pivot.augmentId].iconUrl && <img src={augments[pivot.augmentId].iconUrl} alt="" className="size-5 rounded" />}
        {augments[pivot.augmentId].name}
      </button>)}
    </div>
    <p className="text-[11px] text-muted-foreground">抽到上方海克斯后参考首件；每行都是替代选择，不代表购买顺序或海克斯带来的胜率。</p>
    <div className="max-h-36 overflow-y-auto rounded border border-border">
      <table className="w-full table-fixed text-left">
        <thead className="sticky top-0 bg-[#10192A] text-[11px] text-muted-foreground">
          <tr><th className="w-24 px-3 py-1.5 font-normal">路线</th><th className="px-3 py-1.5 font-normal">首件装备</th><th className="w-24 px-3 py-1.5 text-right font-normal">样本</th></tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {selected.items.map((item, index) => <tr key={`${item.style}-${item.itemId}-${index}`}>
            <th scope="row" className="px-3 py-2 font-medium text-secondary-foreground">{item.style === '不拆' ? '未区分流派' : item.style || '未区分流派'}</th>
            <td className="px-3 py-2 text-foreground" title={items[item.itemId]?.fullDesc || items[item.itemId]?.brief}>
              <span className="flex items-center gap-2">
                {items[item.itemId]?.iconUrl && <img src={items[item.itemId].iconUrl} alt="" className="size-6 rounded" />}
                {item.name}
              </span>
            </td>
            <td className="px-3 py-2 text-right text-[11px] tabular-nums text-muted-foreground">
              {item.games.toLocaleString()} 局{item.lowSample && <span className="ml-1 text-amber-300">低样本</span>}
              {item.styleHolders !== undefined && <span className="ml-1">· 流派样本 {item.styleHolders.toLocaleString()}</span>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {selected.items.some(item => item.style === '不拆' || !item.style) &&
      <p className="text-[11px] text-muted-foreground">「未区分流派」表示上游未按流派拆分这条首件统计；流派样本为对应流派的参考总量，并非该装备的购买次数。</p>}
  </section>
}
