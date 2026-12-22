import React, { useState } from 'react'
import type { AugmentMeta, AugmentPivotBuild, ItemMeta } from '@shared/types'

interface Props {
  pivots: AugmentPivotBuild[]
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  onHoverItem?: (item: ItemMeta | null) => void
  onHoverAugment?: (augmentId: string | null) => void
}

export function HeroPivotBuilds({ pivots, augments, items, onHoverItem, onHoverAugment }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const available = pivots.filter((pivot) => augments[pivot.augmentId] && pivot.items.length > 0)
  const selected = available.find((pivot) => pivot.augmentId === selectedId) ?? available[0]
  if (!selected) return null

  const activeAug = augments[selected.augmentId]

  return (
    <section
      aria-label="特定海克斯变阵首件"
      className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start text-xs"
    >
      {/* Left Rail: Trigger Augments */}
      <div aria-label="选择变阵海克斯" className="lg:col-span-4 flex flex-col gap-2">
        {available.map((pivot) => {
          const aug = augments[pivot.augmentId]
          const active = pivot.augmentId === selected.augmentId
          return (
            <button
              key={pivot.augmentId}
              type="button"
              aria-pressed={active}
              title={aug.desc}
              onClick={() => setSelectedId(pivot.augmentId)}
              onMouseEnter={() => onHoverAugment?.(pivot.augmentId)}
              onMouseLeave={() => onHoverAugment?.(null)}
              className={`w-full rounded-xl border p-3 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring flex items-center gap-3 ${
                active
                  ? 'border-accent/50 bg-gradient-to-r from-[#122638] to-[#0c1828] text-foreground shadow-sm'
                  : 'border-white/[0.08] bg-[#0b1220] text-muted-foreground hover:border-primary/30 hover:text-foreground'
              }`}
            >
              {aug.iconUrl && (
                <img
                  src={aug.iconUrl}
                  alt=""
                  className="size-9 rounded-lg bg-black/50 p-0.5 border border-white/15 shrink-0"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-foreground truncate">{aug.name}</div>
                <p className="text-[11px] text-muted-foreground truncate mt-0.5">{aug.desc}</p>
              </div>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-muted-foreground tabular-nums shrink-0">
                {pivot.items.length} 项
              </span>
            </button>
          )
        })}
      </div>

      {/* Right Stage: Pivot First-Item Table */}
      <div className="lg:col-span-8 rounded-2xl border border-primary/22 bg-[#0b1220] p-5 space-y-3.5">
        <div className="flex items-start gap-3 border-b border-white/[0.06] pb-3.5">
          {activeAug.iconUrl && (
            <img
              src={activeAug.iconUrl}
              alt=""
              className="size-11 rounded-lg bg-black/50 p-0.5 border border-white/20 shrink-0"
            />
          )}
          <div className="min-w-0">
            <h2 className="font-runeterra text-base font-bold text-foreground">
              抽到【{activeAug.name}】后的首件参考
            </h2>
            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
              抽到上方海克斯后参考首件；每行都是替代选择，不代表购买顺序或海克斯带来的胜率。
            </p>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#080e1a]">
          <table className="w-full table-fixed text-left">
            <thead className="bg-[#101a2e] text-[11px] text-muted-foreground border-b border-white/[0.06]">
              <tr>
                <th className="w-32 px-4 py-2.5 font-medium">路线</th>
                <th className="px-4 py-2.5 font-medium">首件装备</th>
                <th className="w-48 px-4 py-2.5 text-right font-medium">样本</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {selected.items.map((item, index) => {
                const meta = items[item.itemId]
                return (
                  <tr
                    key={`${item.style}-${item.itemId}-${index}`}
                    className="hover:bg-white/[0.03] transition"
                    onMouseEnter={() => meta && onHoverItem?.(meta)}
                    onMouseLeave={() => onHoverItem?.(null)}
                  >
                    <th scope="row" className="px-4 py-2.5 font-semibold text-secondary-foreground">
                      {item.style === '不拆' ? '未区分流派' : item.style || '未区分流派'}
                    </th>
                    <td
                      className="px-4 py-2.5 text-foreground cursor-help"
                      title={meta?.fullDesc || meta?.brief}
                    >
                      <span className="flex items-center gap-2.5">
                        {meta?.iconUrl && (
                          <img
                            src={meta.iconUrl}
                            alt=""
                            className="size-7 rounded-md border border-primary/30"
                          />
                        )}
                        <span className="font-semibold text-xs">{item.name}</span>
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-[11px] tabular-nums text-muted-foreground">
                      {item.games.toLocaleString()} 局
                      {item.lowSample && (
                        <span className="ml-1.5 text-amber-300 font-medium">低样本</span>
                      )}
                      {item.styleHolders !== undefined && (
                        <span className="ml-1">
                          · 流派样本 {item.styleHolders.toLocaleString()}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {selected.items.some((item) => item.style === '不拆' || !item.style) && (
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            「未区分流派」表示上游未按流派拆分这条首件统计；流派样本为对应流派的参考总量，并非该装备的购买次数。
          </p>
        )}
      </div>
    </section>
  )
}
