import React, { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Plus, RotateCcw, Search, Sparkles, X } from 'lucide-react'
import { matchesSearchQuery } from '@shared/pinyin'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RARITY_BADGE, RARITY_LABEL } from './heroGuideStyles'
import type {
  AugmentMeta,
  AugmentRarity,
  HeroDetailGuide,
  HeroSynergySimulationResult,
  ItemMeta
} from '@shared/types'

interface HeroSynergySimulatorPanelProps {
  guide: HeroDetailGuide
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  onHoverItem: (item: ItemMeta | null) => void
  onHoverAugment: (augmentId: string | null) => void
  onOpenInAugmentDex: (augmentId: string) => void
}

type RarityFilter = 'all' | AugmentRarity

export const HeroSynergySimulatorPanel: React.FC<HeroSynergySimulatorPanelProps> = ({
  guide,
  augments,
  items,
  onHoverItem,
  onHoverAugment,
  onOpenInAugmentDex
}) => {
  const [pickedIds, setPickedIds] = useState<string[]>([])
  const [rarityFilter, setRarityFilter] = useState<RarityFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [result, setResult] = useState<HeroSynergySimulationResult | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setPickedIds([])
    setSearchQuery('')
    setResult(null)
  }, [guide.hero.id])

  useEffect(() => {
    const simulate = window.hexbuddy?.simulateHeroSynergy
    if (typeof simulate !== 'function') return
    let active = true
    setLoading(true)
    simulate(guide.hero.id, pickedIds, rarityFilter)
      .then((res) => {
        if (active) setResult(res)
      })
      .catch(() => {
        if (active) setResult(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [guide.hero.id, pickedIds, rarityFilter])

  const selectableAugments = useMemo(() => {
    const pickedSet = new Set(pickedIds)
    const pool = guide.augments
      .filter((row) => !pickedSet.has(row.augmentId) && Boolean(augments[row.augmentId]))
      .map((row) => ({ stat: row, meta: augments[row.augmentId]! }))
    if (searchQuery.trim()) {
      return pool
        .filter(({ meta }) =>
          matchesSearchQuery(searchQuery, {
            name: meta.name,
            pinyinFull: meta.pinyinFull,
            pinyinInitials: meta.pinyinInitials,
            extraKeywords: meta.desc
          })
        )
        .slice(0, 12)
    }
    return [...pool].sort((a, b) => b.stat.smoothedWinRate - a.stat.smoothedWinRate).slice(0, 10)
  }, [guide.augments, augments, pickedIds, searchQuery])

  const togglePick = (augmentId: string): void => {
    setPickedIds((prev) => {
      if (prev.includes(augmentId)) return prev.filter((id) => id !== augmentId)
      if (prev.length >= 2) return [prev[1], augmentId]
      return [...prev, augmentId]
    })
  }

  return (
    <div
      data-testid="hero-synergy-simulator"
      className="rounded-xl border border-primary/25 bg-[#091120] p-3.5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-accent shrink-0" />
          <div>
            <h3 className="text-xs font-bold text-[#F0E6D2]">
              海克斯 × 出装 实时联动试搭（下一张选什么）
            </h3>
            <p className="text-[11px] text-muted-foreground">
              点选 1～2 张已拿海克斯，实时复用局内引擎重算「最佳下一张」与「推荐出装路线变化」
            </p>
          </div>
        </div>
        {pickedIds.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setPickedIds([])}
            className="text-[11px] text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            清空试搭
          </Button>
        )}
      </div>

      {/* Selected augments + search picker */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-muted-foreground shrink-0">
          已拿 ({pickedIds.length}/2)：
        </span>
        {pickedIds.length === 0 ? (
          <span className="text-[11px] text-slate-400">尚未选择，可点下方热门海克斯或搜索添加</span>
        ) : (
          pickedIds.map((id) => {
            const aug = augments[id]
            if (!aug) return null
            return (
              <button
                key={id}
                type="button"
                onClick={() => togglePick(id)}
                onMouseEnter={() => onHoverAugment(id)}
                onMouseLeave={() => onHoverAugment(null)}
                className="inline-flex items-center gap-1.5 rounded-md border border-accent/45 bg-accent/14 px-2 py-1 text-xs font-semibold text-accent cursor-pointer hover:border-rose-400/60"
              >
                {aug.iconUrl && (
                  <img src={aug.iconUrl} alt="" className="size-4 rounded-sm bg-black/40" />
                )}
                <span>{aug.name}</span>
                <X className="size-3 opacity-80" />
              </button>
            )
          })
        )}

        <div className="relative ml-auto w-44">
          <Search className="size-3 text-primary/70 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜海克斯加入试搭…"
            aria-label="搜索海克斯加入试搭"
            className="h-7 pl-7 text-[11px] bg-[#060b14] border-white/10"
          />
        </div>
      </div>

      {/* Quick-pick augment chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        {selectableAugments.map(({ meta }) => (
          <button
            key={meta.id}
            type="button"
            onClick={() => togglePick(meta.id)}
            onMouseEnter={() => onHoverAugment(meta.id)}
            onMouseLeave={() => onHoverAugment(null)}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0d1627] px-2 py-0.5 text-[11px] text-[#dbe5f4] hover:border-accent/45 hover:text-accent transition cursor-pointer"
          >
            <Plus className="size-2.5 opacity-70" />
            <span>{meta.name}</span>
          </button>
        ))}
      </div>

      {/* Live recalculated build route comparison */}
      {result && result.simulatedItemIds.length > 0 && (
        <div className="rounded-lg border border-white/10 bg-[#060b14] px-3 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-primary">联动出装路线：{result.routeTitle}</span>
              {result.routeChanged && (
                <span className="rounded border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                  已触发海克斯变阵
                </span>
              )}
            </div>
            {result.routeReason && (
              <span className="text-[10.5px] text-muted-foreground truncate max-w-[360px]">
                {result.routeReason}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {result.recommendedShoeId && items[result.recommendedShoeId] && (
              <div
                onMouseEnter={() => onHoverItem(items[result.recommendedShoeId!])}
                onMouseLeave={() => onHoverItem(null)}
                className="inline-flex items-center gap-1 rounded border border-white/12 bg-[#0d1627] px-1.5 py-1 text-[11px] text-slate-300 cursor-help"
              >
                <img
                  src={items[result.recommendedShoeId].iconUrl}
                  alt={items[result.recommendedShoeId].name}
                  className="size-5 rounded-sm"
                />
                <span>{items[result.recommendedShoeId].name}</span>
              </div>
            )}
            {result.simulatedItemIds.map((itemId, idx) => {
              const item = items[itemId]
              if (!item) return null
              const changedSlot = result.routeChanged && result.baselineItemIds[idx] !== itemId
              return (
                <React.Fragment key={`${itemId}-${idx}`}>
                  <div
                    onMouseEnter={() => onHoverItem(item)}
                    onMouseLeave={() => onHoverItem(null)}
                    className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] cursor-help ${
                      changedSlot
                        ? 'border-amber-400/50 bg-amber-500/10 text-amber-100'
                        : 'border-primary/25 bg-[#0d1627] text-foreground'
                    }`}
                  >
                    <img src={item.iconUrl} alt={item.name} className="size-5 rounded-sm" />
                    <span>{item.name}</span>
                  </div>
                  {idx < result.simulatedItemIds.length - 1 && (
                    <ArrowRight className="size-3 text-primary/45 shrink-0" />
                  )}
                </React.Fragment>
              )
            })}
          </div>
        </div>
      )}

      {/* Next best augments list */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[#dbe5f4]">
            {pickedIds.length > 0
              ? `基于已选 ${pickedIds.length} 张推荐的下一张海克斯`
              : '综合推荐起手海克斯'}
            {loading ? '（计算中…）' : ''}
          </span>
          <ToggleGroup
            value={[rarityFilter]}
            onValueChange={(vals) => {
              const next = vals[0] as RarityFilter | undefined
              if (next) setRarityFilter(next)
            }}
            className="bg-[#060b14] p-0.5 border border-white/[0.06]"
          >
            <ToggleGroupItem value="all" className="px-2 py-0.5 text-[10.5px]">
              全部品阶
            </ToggleGroupItem>
            <ToggleGroupItem value="prismatic" className="px-2 py-0.5 text-[10.5px]">
              棱彩
            </ToggleGroupItem>
            <ToggleGroupItem value="gold" className="px-2 py-0.5 text-[10.5px]">
              黄金
            </ToggleGroupItem>
            <ToggleGroupItem value="silver" className="px-2 py-0.5 text-[10.5px]">
              白银
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {result && result.nextAugments.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {result.nextAugments.slice(0, 8).map((row) => {
              const meta = augments[row.augmentId]
              return (
                <div
                  key={row.augmentId}
                  onMouseEnter={() => onHoverAugment(row.augmentId)}
                  onMouseLeave={() => onHoverAugment(null)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0d1627] px-2.5 py-2 hover:border-accent/40 transition"
                >
                  <button
                    type="button"
                    onClick={() => onOpenInAugmentDex(row.augmentId)}
                    className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                  >
                    {meta?.iconUrl && (
                      <img
                        src={meta.iconUrl}
                        alt=""
                        className="size-7 rounded bg-black/50 p-0.5 border border-white/15 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-foreground truncate">
                          {row.name}
                        </span>
                        <span
                          className={`text-[9.5px] px-1 py-0.2 rounded border ${RARITY_BADGE[row.rarity]}`}
                        >
                          {RARITY_LABEL[row.rarity]}
                        </span>
                        {row.comboName && (
                          <span className="text-[9.5px] px-1 py-0.2 rounded border border-amber-400/45 bg-amber-500/15 text-amber-200 font-semibold">
                            ✨ {row.comboName}
                          </span>
                        )}
                      </div>
                      <p className="text-[10.5px] text-muted-foreground truncate mt-0.5">
                        {row.reason}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    {row.observedWinRate !== null && (
                      <span className="text-[11px] font-bold text-accent tabular-nums">
                        {(row.observedWinRate * 100).toFixed(1)}%
                      </span>
                    )}
                    {pickedIds.length < 2 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => togglePick(row.augmentId)}
                        title="加入试搭继续看下一张"
                        className="h-6 px-1.5 text-[10.5px] border border-white/10 hover:border-accent/50"
                      >
                        <Plus className="size-3" />
                        试搭
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
