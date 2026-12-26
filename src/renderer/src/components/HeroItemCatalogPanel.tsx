import React, { useMemo, useState } from 'react'
import { Filter, Link2, Sparkles } from 'lucide-react'
import {
  buildHeroItemAnalytics,
  type ItemAttributeCategory,
  type ItemSlotFilter,
  type ItemStatScope
} from '@shared/heroItemAnalytics'
import type { AugmentMeta, HeroDetailGuide, ItemMeta, MinSampleThreshold } from '@shared/types'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

interface HeroItemCatalogPanelProps {
  guide: HeroDetailGuide
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  minSampleThreshold: MinSampleThreshold
  defaultScope: 'all' | 'exclude-augment'
  onChangeMinSample: (val: MinSampleThreshold) => void
  onChangeDefaultScope: (val: 'all' | 'exclude-augment') => void
  onHoverItem: (item: ItemMeta | null) => void
  onOpenInAugmentDex: (augId: string) => void
}

const SLOT_LABELS: Record<Exclude<ItemSlotFilter, 'all'>, string> = {
  '1': '第 1 件',
  '2': '第 2 件',
  '3': '第 3 件',
  '4+': '第 4-6 件'
}

const ATTRIBUTE_FILTERS: ReadonlyArray<{ key: ItemAttributeCategory; label: string }> = [
  { key: 'all', label: '全部属性' },
  { key: 'ad', label: '攻击力' },
  { key: 'ap', label: '法强' },
  { key: 'crit', label: '暴击' },
  { key: 'onhit', label: '攻速特效' },
  { key: 'tank', label: '坦克生存' },
  { key: 'pen-grievous', label: '穿透重伤' },
  { key: 'sustain-haste', label: '续航冷却' }
]

export const HeroItemCatalogPanel: React.FC<HeroItemCatalogPanelProps> = ({
  guide,
  augments,
  items,
  minSampleThreshold,
  defaultScope,
  onChangeMinSample,
  onChangeDefaultScope,
  onHoverItem,
  onOpenInAugmentDex
}) => {
  const [slot, setSlot] = useState<ItemSlotFilter>('all')
  const [scope, setScope] = useState<ItemStatScope>(defaultScope)
  const [attribute, setAttribute] = useState<ItemAttributeCategory>('all')
  const [selectedAugmentId, setSelectedAugmentId] = useState<string | null>(null)

  const analytics = useMemo(
    () =>
      buildHeroItemAnalytics(guide, items, augments, {
        slot,
        scope,
        attribute,
        augmentId: selectedAugmentId,
        minSample: minSampleThreshold
      }),
    [guide, items, augments, slot, scope, attribute, selectedAugmentId, minSampleThreshold]
  )

  const activeAugmentId = selectedAugmentId || analytics.selectableAugmentIds[0] || null

  const handleScopeChange = (next: ItemStatScope): void => {
    setScope(next)
    if (next === 'all' || next === 'exclude-augment') {
      onChangeDefaultScope(next)
    }
  }

  return (
    <section
      aria-label="英雄装备顺位与统计口径"
      className="flex-1 min-h-0 flex flex-col bg-[#060A12] text-xs"
    >
      {/* Controls Bar */}
      <div className="px-4 py-2.5 xl:px-5 border-b border-white/[0.07] bg-[#0a111f] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Scope Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground flex items-center gap-1 shrink-0">
              <Filter className="size-3 text-primary/80" />
              口径
            </span>
            <ToggleGroup
              value={[scope]}
              onValueChange={(vals) => {
                const next = vals[0] as ItemStatScope | undefined
                if (next) handleScopeChange(next)
              }}
              className="bg-[#060b14] p-0.5 border border-white/[0.06]"
            >
              <ToggleGroupItem value="all" className="px-2 py-0.5 text-[11px]">
                全部数据
              </ToggleGroupItem>
              <ToggleGroupItem value="exclude-augment" className="px-2 py-0.5 text-[11px]">
                排除海克斯联动
              </ToggleGroupItem>
              <ToggleGroupItem
                value="by-augment"
                disabled={analytics.selectableAugmentIds.length === 0}
                className="px-2 py-0.5 text-[11px]"
              >
                指定海克斯
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          {/* Slot Selector (hidden when viewing specific augment conditional items) */}
          {scope !== 'by-augment' && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground shrink-0">顺位</span>
              <ToggleGroup
                value={[slot]}
                onValueChange={(vals) => {
                  const next = vals[0] as ItemSlotFilter | undefined
                  if (next) setSlot(next)
                }}
                className="bg-[#060b14] p-0.5 border border-white/[0.06]"
              >
                <ToggleGroupItem value="all" className="px-2 py-0.5 text-[11px]">
                  全部
                </ToggleGroupItem>
                <ToggleGroupItem value="1" className="px-2 py-0.5 text-[11px]">
                  第 1 件
                </ToggleGroupItem>
                <ToggleGroupItem value="2" className="px-2 py-0.5 text-[11px]">
                  第 2 件
                </ToggleGroupItem>
                <ToggleGroupItem value="3" className="px-2 py-0.5 text-[11px]">
                  第 3 件
                </ToggleGroupItem>
                <ToggleGroupItem value="4+" className="px-2 py-0.5 text-[11px]">
                  第 4-6 件
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          )}
        </div>

        {/* Low-Sample Threshold */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground shrink-0">最小样本</span>
          <ToggleGroup
            value={[String(minSampleThreshold)]}
            onValueChange={(vals) => {
              const v = Number(vals[0])
              if (
                v === 0 ||
                v === 200 ||
                v === 500 ||
                v === 1000 ||
                v === 3000 ||
                v === 10000 ||
                v === 30000
              ) {
                onChangeMinSample(v)
              }
            }}
            className="bg-[#060b14] p-0.5 border border-white/[0.06]"
          >
            <ToggleGroupItem value="0" className="px-2 py-0.5 text-[11px]">
              全样本
            </ToggleGroupItem>
            <ToggleGroupItem value="3000" className="px-2 py-0.5 text-[11px]">
              ≥3k
            </ToggleGroupItem>
            <ToggleGroupItem value="10000" className="px-2 py-0.5 text-[11px]">
              ≥1w
            </ToggleGroupItem>
            <ToggleGroupItem value="30000" className="px-2 py-0.5 text-[11px]">
              ≥3w
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>

      {/* Attribute Tag Filter Bar (when viewing general / non-augment-specific items) */}
      {scope !== 'by-augment' && (
        <div
          aria-label="按装备属性筛选"
          className="px-4 py-1.5 xl:px-5 border-b border-white/[0.06] bg-[#080e1a] flex items-center gap-1.5 overflow-x-auto shrink-0"
        >
          <span className="text-[11px] text-muted-foreground shrink-0 mr-0.5">属性</span>
          {ATTRIBUTE_FILTERS.map((cat) => {
            const active = attribute === cat.key
            return (
              <button
                key={cat.key}
                type="button"
                aria-pressed={active}
                onClick={() => setAttribute(cat.key)}
                className={`px-2 py-0.5 rounded-md border text-[11px] font-medium shrink-0 cursor-pointer transition ${
                  active
                    ? 'border-primary/60 bg-primary/20 text-[#F0E6D2]'
                    : 'border-white/[0.08] bg-[#0c1424] text-muted-foreground hover:text-foreground hover:border-white/20'
                }`}
              >
                {cat.label}
              </button>
            )
          })}
        </div>
      )}

      {/* Specific Augment Quick Picker when scope === 'by-augment' */}
      {scope === 'by-augment' && analytics.selectableAugmentIds.length > 0 && (
        <div className="px-4 py-2 xl:px-5 border-b border-white/[0.06] bg-[#080e1a] flex items-center gap-1.5 overflow-x-auto shrink-0">
          <span className="text-[11px] text-muted-foreground shrink-0 mr-1 flex items-center gap-1">
            <Sparkles className="size-3 text-accent" />
            指定海克斯：
          </span>
          {analytics.selectableAugmentIds.slice(0, 14).map((augId) => {
            const aug = augments[augId]
            if (!aug) return null
            const active = augId === activeAugmentId
            return (
              <button
                key={augId}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedAugmentId(augId)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium shrink-0 cursor-pointer transition ${
                  active
                    ? 'border-accent/55 bg-accent/15 text-accent'
                    : 'border-white/[0.08] bg-[#0d1627] text-muted-foreground hover:text-foreground hover:border-primary/35'
                }`}
              >
                {aug.iconUrl && (
                  <img src={aug.iconUrl} alt="" className="size-4 rounded bg-black/50" />
                )}
                <span>{aug.name}</span>
              </button>
            )
          })}
        </div>
      )}

      {/* Main Item Analytics Table */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 xl:p-5 space-y-3">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground flex-wrap gap-2">
          <span>
            {scope === 'exclude-augment'
              ? '已排除仅靠特定海克斯触发的变阵/任务装，还原纯净常规出装参考'
              : scope === 'by-augment'
                ? '展示选中海克斯的实测条件首件与机制绑定装备'
                : '第 1~3 件来自有序三件套统计，第 4~6 件来自同英雄成装持有样本'}
          </span>
          <span className="tabular-nums">
            共显示 {analytics.rows.length} 件
            {analytics.hiddenLowSampleCount > 0
              ? ` · 已过滤 ${analytics.hiddenLowSampleCount} 件低样本`
              : ''}
          </span>
        </div>

        {analytics.rows.length === 0 ? (
          <div className="rounded-xl border border-white/[0.08] bg-[#0b1220] px-4 py-10 text-center text-muted-foreground">
            当前筛选条件下暂无达标装备样本，可尝试放宽「最小样本」或切换「全部数据」。
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0b1220]">
            <table className="w-full text-left">
              <thead className="sticky top-0 z-10 bg-[#101a2e] text-[11px] text-muted-foreground border-b border-white/[0.06]">
                <tr>
                  <th className="w-24 px-3.5 py-2.5 font-medium">顺位</th>
                  <th className="px-3.5 py-2.5 font-medium">装备与联动</th>
                  <th className="w-24 px-3.5 py-2.5 text-right font-medium">胜率</th>
                  <th className="w-28 px-3.5 py-2.5 text-right font-medium">相对英雄差</th>
                  <th className="w-28 px-3.5 py-2.5 text-right font-medium">样本</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {analytics.rows.map((row) => {
                  const meta = items[row.itemId]
                  if (!meta) return null
                  const deltaPp = row.deltaWinRate * 100
                  return (
                    <tr
                      key={`${row.slot}-${row.itemId}`}
                      className="hover:bg-white/[0.03] transition"
                      onMouseEnter={() => onHoverItem(meta)}
                      onMouseLeave={() => onHoverItem(null)}
                    >
                      <td className="px-3.5 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-white/[0.06] text-secondary-foreground">
                          {row.source === 'augment-rule'
                            ? '机制绑定'
                            : row.source === 'augment-bound'
                              ? '联动首件'
                              : SLOT_LABELS[row.slot]}
                        </span>
                      </td>
                      <td className="px-3.5 py-2">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <img
                            src={meta.iconUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="size-7 rounded-md border border-primary/30 shrink-0"
                          />
                          <span className="font-semibold text-foreground">{meta.name}</span>
                          {row.linkedAugmentIds.slice(0, 2).map((augId) => {
                            const aug = augments[augId]
                            if (!aug) return null
                            return (
                              <button
                                key={augId}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onOpenInAugmentDex(augId)
                                }}
                                title={`海克斯联动：${aug.name}（点击查看海克斯图鉴）`}
                                className="inline-flex items-center gap-1 rounded border border-amber-400/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/22 cursor-pointer transition"
                              >
                                <Link2 className="size-2.5 shrink-0" />
                                <span>联动 · {aug.name}</span>
                              </button>
                            )
                          })}
                        </div>
                      </td>
                      <td className="px-3.5 py-2 text-right font-bold tabular-nums text-[#dce5f2]">
                        {row.games > 0 ? `${(row.winRate * 100).toFixed(1)}%` : '—'}
                      </td>
                      <td
                        className={`px-3.5 py-2 text-right font-semibold tabular-nums ${
                          row.games === 0
                            ? 'text-muted-foreground'
                            : deltaPp >= 1.5
                              ? 'text-accent'
                              : deltaPp <= -2
                                ? 'text-rose-400'
                                : 'text-muted-foreground'
                        }`}
                      >
                        {row.games > 0
                          ? `${deltaPp >= 0 ? '+' : ''}${deltaPp.toFixed(1)}pp`
                          : '机制参考'}
                      </td>
                      <td className="px-3.5 py-2 text-right text-[11px] tabular-nums text-muted-foreground whitespace-nowrap">
                        {row.games > 0 ? `${row.games.toLocaleString()} 局` : '规则联动'}
                        {row.lowSample && row.games > 0 && (
                          <span className="ml-1 text-amber-300">低样本</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
