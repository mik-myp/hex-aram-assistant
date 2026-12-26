import React, { useEffect, useRef, useState } from 'react'
import { Compass, ShieldAlert, Sparkles } from 'lucide-react'
import type { ArchetypeCard, AugmentMeta, ItemMeta } from '@shared/types'

interface HeroArchetypeStripProps {
  archetypes: ArchetypeCard[]
  augments: Record<string, AugmentMeta>
  items?: Record<string, ItemMeta>
  onHoverItem?: (item: ItemMeta | null) => void
  onHoverAugment?: (augmentId: string | null) => void
  onOpenInAugmentDex?: (augmentId: string) => void
}

export function HeroArchetypeStrip({
  archetypes,
  augments,
  items = {},
  onHoverItem,
  onHoverAugment,
  onOpenInAugmentDex
}: HeroArchetypeStripProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const detailScrollRef = useRef<HTMLDivElement | null>(null)
  const selected = archetypes.find((card) => card.id === selectedId) ?? archetypes[0]

  useEffect(() => {
    const el = detailScrollRef.current as unknown as { scrollTop: number } | null
    if (el) el.scrollTop = 0
  }, [selected?.id])

  if (!selected) return null

  const starters = selected.starterAugmentIds ?? selected.coreAugmentIds

  return (
    <section
      aria-label="单核弹性流派"
      className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:divide-x lg:divide-primary/14 overflow-y-auto lg:overflow-hidden"
    >
      {/* Left Column: Fixed Header + Independent Scrollable Route Cards */}
      <div className="lg:col-span-4 flex min-h-0 min-w-0 flex-col bg-[#070b14] border-b border-primary/14 lg:border-b-0">
        <div className="px-4 py-2 border-b border-white/[0.07] bg-[#0b1220] flex items-center justify-between text-xs font-semibold text-[#F0E6D2] shrink-0">
          <span>可选流派路线</span>
          <span className="text-[11px] text-muted-foreground font-normal tabular-nums">
            {archetypes.length} 套
          </span>
        </div>

        <div
          aria-label="选择流派"
          className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain p-3 flex flex-col gap-2"
        >
          {archetypes.map((card, idx) => {
            const active = card.id === selected.id
            return (
              <button
                key={card.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedId(card.id)}
                className={`w-full rounded-xl border p-3 text-left transition cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                  active
                    ? 'border-primary/55 bg-gradient-to-r from-[#162540] to-[#0e182c] shadow-[inset_0_1px_0_rgba(232,210,157,0.12)]'
                    : 'border-white/[0.08] bg-[#0b1220] hover:border-primary/30 hover:bg-[#101a2d]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-[11px] font-mono tabular-nums ${active ? 'text-primary font-bold' : 'text-muted-foreground'}`}
                    >
                      0{idx + 1}
                    </span>
                    <span
                      className={`text-sm font-bold truncate ${active ? 'text-secondary-foreground' : 'text-foreground'}`}
                    >
                      {card.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {card.winRate !== undefined && (
                      <span
                        className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded border ${
                          card.winRate >= 0.5
                            ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-300'
                            : 'border-white/10 bg-white/[0.04] text-muted-foreground'
                        }`}
                      >
                        {(card.winRate * 100).toFixed(1)}%
                      </span>
                    )}
                    {card.badge && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-md border shrink-0 font-medium ${
                          active
                            ? 'border-accent/40 bg-accent/14 text-[#64f4e8]'
                            : 'border-white/10 bg-white/[0.04] text-muted-foreground'
                        }`}
                      >
                        {card.badge}
                      </span>
                    )}
                  </div>
                </div>
                {card.summary && (
                  <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed line-clamp-2">
                    {card.summary}
                  </p>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Right Column: Fixed Route Header + Independent Scrollable Blueprint */}
      <div className="lg:col-span-8 flex min-h-0 min-w-0 flex-col bg-[#060A12]">
        <div className="px-4 py-3 xl:px-5 border-b border-primary/18 bg-[#0a111f] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-runeterra text-base xl:text-lg font-bold text-secondary-foreground">
                {selected.title}
              </h2>
              {selected.winRate !== undefined && (
                <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md border border-emerald-400/30 bg-emerald-500/10 text-emerald-300 font-medium">
                  胜率 {(selected.winRate * 100).toFixed(1)}%
                  {selected.buildPathGames
                    ? ` · ${selected.buildPathGames.toLocaleString()}场`
                    : ''}
                </span>
              )}
              {selected.badge && (
                <span className="text-[11px] px-2 py-0.5 rounded-md border border-accent/35 bg-accent/12 text-[#64f4e8] font-medium">
                  {selected.badge}
                </span>
              )}
            </div>
            {selected.summary && (
              <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                {selected.summary}
              </p>
            )}
          </div>
          <span className="text-[11px] text-muted-foreground/80 shrink-0">
            机制与单卡参考，未验证组合胜率
          </span>
        </div>

        <div
          ref={detailScrollRef}
          className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain p-4 xl:p-5 flex flex-col gap-4"
        >
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Starter Augments */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0b1220] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-primary" />
                  <span>单核启动卡</span>
                </p>
                <span className="text-[11px] text-muted-foreground">任一张即可启动，不必凑齐</span>
              </div>
              <div className="flex flex-col gap-2">
                {starters.map((id) => {
                  const aug = augments[id]
                  return (
                    <div
                      key={id}
                      title={aug?.desc}
                      onMouseEnter={() => onHoverAugment?.(id)}
                      onMouseLeave={() => onHoverAugment?.(null)}
                      onClick={() => onOpenInAugmentDex?.(id)}
                      className={`flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#0e1729] px-3 py-2 transition ${
                        onOpenInAugmentDex
                          ? 'cursor-pointer hover:border-primary/45 hover:bg-[#132038]'
                          : 'cursor-help'
                      }`}
                    >
                      {aug?.iconUrl && (
                        <img
                          src={aug.iconUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="size-8 rounded-md bg-black/50 p-0.5 border border-white/15 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-foreground truncate">
                          {aug?.name ?? id}
                        </div>
                        {aug?.desc && (
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {aug.desc}
                          </p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Recommended Items */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0b1220] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-accent" />
                  <span>装备参考</span>
                </p>
                <span className="text-[11px] text-muted-foreground">按实际对局灵活调整</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" title={selected.itemPivotTip}>
                {selected.recommendedItems.map((id) => {
                  const item = items[id]
                  return (
                    <div
                      key={id}
                      title={item ? `${item.name}：${item.fullDesc || item.brief || ''}` : id}
                      onMouseEnter={() => item && onHoverItem?.(item)}
                      onMouseLeave={() => onHoverItem?.(null)}
                      className="flex items-center gap-2.5 rounded-lg border border-primary/20 bg-[#0e1729] hover:border-primary/45 px-2.5 py-2 transition cursor-help"
                    >
                      {item?.iconUrl && (
                        <img
                          src={item.iconUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="size-8 rounded-md border border-primary/30 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-foreground truncate">
                          {item?.name ?? id}
                        </div>
                        {item?.totalGold ? (
                          <div className="text-[11px] text-muted-foreground tabular-nums">
                            {item.totalGold} 金币
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Tactical Notes Footer */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-white/[0.07] bg-[#0b1220] px-3.5 py-2.5 text-xs">
              <div className="text-[11px] font-semibold text-secondary-foreground mb-1">
                优选词条
              </div>
              <p className="text-muted-foreground leading-relaxed">
                {selected.flexTagPool?.join(' / ') || '英雄适配属性'}
              </p>
            </div>
            <div className="rounded-xl border border-amber-400/20 bg-amber-500/[0.05] px-3.5 py-2.5 text-xs">
              <div className="text-[11px] font-semibold text-amber-200 mb-1 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>抽歪退路</span>
              </div>
              <p className="text-[#d6deea] leading-relaxed">
                {selected.pivotFallbackTip ?? '沿用英雄常规核心，不硬赌。'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
