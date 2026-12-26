import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Crown, Link2, Search, Sparkles } from 'lucide-react'
import { matchesSearchQuery } from '@shared/pinyin'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RARITY_BADGE, RARITY_LABEL } from './HeroGuide'
import { TIER_STYLE } from './TierRadar'
import type {
  AugmentMeta,
  AugmentRarity,
  AugmentReverseDetail,
  HeroMeta,
  ItemMeta
} from '@shared/types'

interface AugmentDexProps {
  augments: Record<string, AugmentMeta>
  heroes: Record<string, HeroMeta>
  items?: Record<string, ItemMeta>
  initialAugmentId?: string | null
  focusSeq?: number
  onJumpToHero: (heroId: string) => void
}

export const AugmentDex: React.FC<AugmentDexProps> = ({
  augments,
  heroes,
  items = {},
  initialAugmentId,
  focusSeq,
  onJumpToHero
}) => {
  const [rarity, setRarity] = useState<'all' | AugmentRarity>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(initialAugmentId || null)
  const [detail, setDetail] = useState<AugmentReverseDetail | null>(null)
  const mainScrollRef = useRef<HTMLElement | null>(null)
  const bestScrollRef = useRef<HTMLDivElement | null>(null)
  const trapScrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (initialAugmentId) setSelectedId(initialAugmentId)
  }, [initialAugmentId, focusSeq])

  const filteredList = useMemo(() => {
    const order: Record<AugmentRarity, number> = { prismatic: 0, gold: 1, silver: 2 }
    return Object.values(augments)
      .filter((a) => {
        if (rarity !== 'all' && a.rarity !== rarity) return false
        return matchesSearchQuery(query, {
          name: a.name,
          pinyinFull: a.pinyinFull,
          pinyinInitials: a.pinyinInitials,
          extraKeywords: a.desc
        })
      })
      .sort((a, b) => order[a.rarity] - order[b.rarity] || a.name.localeCompare(b.name, 'zh-CN'))
  }, [augments, rarity, query])

  useEffect(() => {
    if (!selectedId && filteredList.length > 0) {
      setSelectedId(filteredList[0].id)
    }
  }, [filteredList, selectedId])

  useEffect(() => {
    if (!selectedId) return
    mainScrollRef.current?.scrollTo({ top: 0 })
    bestScrollRef.current?.scrollTo({ top: 0 })
    trapScrollRef.current?.scrollTo({ top: 0 })
    let current = true
    setDetail(null)
    window.hexbuddy
      .getAugmentReverse(selectedId)
      .then((next) => {
        if (current) setDetail(next)
      })
      .catch(() => {
        if (current) setDetail(null)
      })
    return () => {
      current = false
    }
  }, [selectedId, augments])

  return (
    <div className="flex-1 flex min-h-0">
      {/* Left Rail: Full Augments Catalog */}
      <aside className="w-72 lg:w-84 xl:w-92 shrink-0 border-r border-primary/18 bg-[#080e1a] flex flex-col min-h-0 h-full">
        <div className="p-3 flex flex-col gap-2.5 border-b border-white/[0.06] bg-[#0a111f]">
          <div className="relative">
            <Search className="size-3.5 text-primary/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜海克斯名 / 效果词 / 拼音 (如 zghs, 暴击)"
              className="h-7.5 pl-8 pr-3 bg-[#0f192b] border-primary/20 placeholder:text-[#7f93ad]"
            />
          </div>

          <ToggleGroup
            value={[rarity]}
            onValueChange={(vals) => {
              const next = vals[0] as 'all' | AugmentRarity | undefined
              if (next) setRarity(next)
            }}
            className="grid grid-cols-4 w-full gap-1 bg-[#060b14] p-0.5 border-white/[0.06]"
          >
            {(
              [
                { key: 'all', label: '全部品阶' },
                { key: 'prismatic', label: '棱彩' },
                { key: 'gold', label: '黄金' },
                { key: 'silver', label: '白银' }
              ] as const
            ).map((r) => (
              <ToggleGroupItem
                key={r.key}
                value={r.key}
                className="px-1 py-1 text-2xs justify-center"
              >
                {r.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <div className="px-3.5 py-1.5 text-[11px] text-muted-foreground border-b border-white/[0.05] bg-[#070c16] flex justify-between tabular-nums">
          <span>海克斯强化图鉴（共 {filteredList.length} 项）</span>
          <span>点击反查天选英雄</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-white/[0.045]">
          {filteredList.map((aug) => {
            const active = aug.id === selectedId
            return (
              <button
                key={aug.id}
                onClick={() => setSelectedId(aug.id)}
                className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left cursor-pointer transition ${
                  active
                    ? 'bg-gradient-to-r from-[#172742] via-[#132037] to-[#0d1729] border-l-2 border-l-primary'
                    : 'hover:bg-[#101a2d]'
                }`}
              >
                {aug.iconUrl ? (
                  <img
                    src={aug.iconUrl}
                    alt={aug.name}
                    loading="lazy"
                    className={`w-9 h-9 rounded-lg bg-black/50 p-0.5 border shrink-0 ${
                      active ? 'border-primary/55' : 'border-white/15'
                    }`}
                  />
                ) : (
                  <div className="w-9 h-9 rounded-lg bg-black/40 border border-white/10 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {aug.name}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 rounded border shrink-0 ${RARITY_BADGE[aug.rarity]}`}
                    >
                      {RARITY_LABEL[aug.rarity]}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate mt-0.5">{aug.desc}</p>
                </div>
              </button>
            )
          })}
        </div>
      </aside>

      {/* Right Stage: Fixed Augment Dossier Banner + 2 Independently Scrollable Columns */}
      <main
        ref={mainScrollRef}
        className="flex-1 min-w-0 min-h-0 flex flex-col overflow-y-auto lg:overflow-hidden bg-[#060A12]"
      >
        {detail ? (
          <>
            {/* Fixed Editorial Augment Dossier Banner */}
            <div
              className={`shrink-0 px-5 py-4 border-b border-primary/18 flex flex-wrap items-center justify-between gap-4 ${
                detail.augment.rarity === 'prismatic'
                  ? 'rarity-frame-prismatic'
                  : detail.augment.rarity === 'gold'
                    ? 'rarity-frame-gold'
                    : 'rarity-frame-silver'
              }`}
            >
              <div className="flex items-start gap-3.5 max-w-3xl min-w-0">
                {detail.augment.iconUrl && (
                  <img
                    src={detail.augment.iconUrl}
                    alt={detail.augment.name}
                    className="size-14 xl:size-16 rounded-xl bg-black/55 p-1 border border-white/20 shadow-lg shrink-0"
                  />
                )}
                <div className="flex flex-col gap-1.5 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="font-runeterra text-xl xl:text-2xl font-bold text-[#F0E6D2] tracking-tight">
                      {detail.augment.name}
                    </h1>
                    <span
                      className={`text-xs px-2.5 py-0.5 rounded-md border font-semibold ${
                        RARITY_BADGE[detail.augment.rarity]
                      }`}
                    >
                      {RARITY_LABEL[detail.augment.rarity]}阶强化
                    </span>
                  </div>
                  <p className="text-xs xl:text-sm text-[#dce6f4] leading-relaxed">
                    {detail.augment.desc}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-4 xl:gap-5 bg-[#070c16]/85 px-4 py-2.5 xl:px-5 xl:py-3 rounded-xl border border-white/12 tabular-nums shrink-0">
                <div>
                  <div className="text-[11px] text-muted-foreground">全英雄合并观测胜率</div>
                  <div className="text-lg xl:text-xl font-bold text-accent mt-0.5">
                    {detail.avgWinRate === null
                      ? '暂无样本'
                      : `${(detail.avgWinRate * 100).toFixed(1)}%`}
                  </div>
                </div>
                <div className="h-8 w-px bg-white/10" />
                <div>
                  <div className="text-[11px] text-muted-foreground">总选取人次</div>
                  <div className="text-lg xl:text-xl font-bold text-foreground mt-0.5">
                    {detail.totalPickGames.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* Synergy Strip: Golden Combo Partners, Linked Items & Stage Timing */}
            {(detail.partnerAugments?.length ||
              detail.linkedItemIds?.length ||
              detail.stageStats ||
              detail.stageBias === 'early' ||
              detail.stageBias === 'late') && (
              <div className="shrink-0 px-5 py-2.5 border-b border-primary/14 bg-[#080f1d] flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px]">
                {detail.partnerAugments && detail.partnerAugments.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-muted-foreground font-medium flex items-center gap-1 shrink-0">
                      <Link2 className="size-3 text-amber-300" />
                      强力搭档
                    </span>
                    {detail.partnerAugments.slice(0, 6).map((partner) => {
                      const pm = augments[partner.augmentId]
                      if (!pm) return null
                      return (
                        <button
                          key={partner.augmentId}
                          type="button"
                          onClick={() => setSelectedId(partner.augmentId)}
                          title={`${partner.comboName}：${partner.desc}${partner.observedWinRate ? `（国服组合 ${(partner.observedWinRate * 100).toFixed(1)}% · ${partner.observedGames} 局）` : ''}`}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-100 hover:bg-amber-500/20 cursor-pointer transition"
                        >
                          {pm.iconUrl && (
                            <img src={pm.iconUrl} alt="" className="size-4 rounded bg-black/50" />
                          )}
                          <span>{pm.name}</span>
                          {partner.observedWinRate !== undefined && (
                            <span className="text-accent font-semibold tabular-nums">
                              {(partner.observedWinRate * 100).toFixed(0)}%
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}

                {detail.linkedItemIds && detail.linkedItemIds.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-muted-foreground font-medium shrink-0">联动装备</span>
                    {detail.linkedItemIds.slice(0, 4).map((iid) => {
                      const im = items[iid]
                      if (!im) return null
                      return (
                        <span
                          key={iid}
                          title={im.fullDesc || im.brief}
                          className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-[#0d1627] px-1.5 py-0.5 text-[#dce5f2]"
                        >
                          <img src={im.iconUrl} alt="" className="size-4 rounded" />
                          <span>{im.name}</span>
                        </span>
                      )
                    })}
                  </div>
                )}

                {detail.stageStats ? (
                  <div className="flex items-center gap-1.5 tabular-nums">
                    <span className="text-muted-foreground font-medium shrink-0">分轮胜率</span>
                    {(['1', '2', '3', '4'] as const).map((st) => {
                      const row = detail.stageStats?.[st]
                      if (!row) return null
                      return (
                        <span
                          key={st}
                          className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[#dce5f2]"
                        >
                          {st}轮 <b className="text-accent">{(row.winRate * 100).toFixed(1)}%</b>
                        </span>
                      )
                    })}
                  </div>
                ) : detail.stageBias === 'early' ? (
                  <span className="rounded border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-200 font-medium">
                    成长 / 任务卡：第 1~2 轮收益更高，第 4 轮偏慢
                  </span>
                ) : detail.stageBias === 'late' ? (
                  <span className="rounded border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-amber-200 font-medium">
                    成装 / 爆发卡：第 3~4 轮即战力更高，第 1 轮偏吃装备
                  </span>
                ) : null}
              </div>
            )}

            {/* Best Abusers vs Worst Traps: Independent Fixed-Header Columns on lg+ */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:divide-x lg:divide-primary/14">
              <section className="lg:col-span-7 flex min-h-0 min-w-0 flex-col bg-[#070b14] border-b border-primary/14 lg:border-b-0">
                <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#0b1220] flex items-baseline justify-between gap-2 flex-wrap shrink-0">
                  <h2 className="text-xs xl:text-sm font-semibold text-[#F0E6D2] flex items-center gap-2">
                    <Crown className="size-4 text-accent shrink-0" />
                    <span>Top 10 天选适配英雄（点击跳转英雄出装）</span>
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    按平滑胜率及相对英雄基准差排序，非选择收益；pp 为百分点
                  </span>
                </div>

                <div
                  ref={bestScrollRef}
                  className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain p-3.5 xl:p-4"
                >
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
                    {detail.bestHeroes.map((fit, idx) => {
                      const h = heroes[fit.heroId]
                      if (!h) return null
                      return (
                        <button
                          key={fit.heroId}
                          onClick={() => onJumpToHero(fit.heroId)}
                          className="p-2.5 rounded-lg bg-[#0d1627] hover:bg-[#14223a] border border-primary/18 hover:border-accent/45 flex items-center justify-between gap-2.5 text-left cursor-pointer transition"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`text-xs font-bold w-5 text-center tabular-nums rounded py-0.5 shrink-0 ${
                                idx === 0
                                  ? 'bg-primary/20 text-secondary-foreground'
                                  : idx < 3
                                    ? 'text-primary'
                                    : 'text-muted-foreground'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <img
                              src={h.avatarUrl}
                              alt={h.name}
                              className="w-9 h-9 rounded-lg border border-primary/35 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-foreground truncate">
                                  {h.name}
                                </span>
                                <span
                                  className={`text-[10px] px-1 rounded border shrink-0 ${TIER_STYLE[h.tier]}`}
                                >
                                  {h.tier}
                                </span>
                              </div>
                              <div className="text-[11px] text-muted-foreground tabular-nums">
                                样本 {fit.games.toLocaleString()} 局
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0 tabular-nums">
                            <div className="text-xs font-bold text-foreground">
                              {(fit.smoothedWinRate * 100).toFixed(1)}%
                            </div>
                            <div className="text-[11px] font-semibold text-accent">
                              {fit.deltaWinRate >= 0 ? '+' : ''}
                              {(fit.deltaWinRate * 100).toFixed(1)}pp
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </section>

              <section className="lg:col-span-5 flex min-h-0 min-w-0 flex-col bg-gradient-to-b from-rose-950/20 via-[#070b14] to-[#070b14]">
                <div className="px-4 py-2.5 border-b border-rose-500/18 bg-[#120b14] flex items-center gap-2 shrink-0">
                  <AlertTriangle className="size-4 text-rose-400 shrink-0" />
                  <h2 className="text-xs xl:text-sm font-semibold text-rose-200">
                    千万慎拿 · 该海克斯避坑英雄榜
                  </h2>
                </div>

                <div
                  ref={trapScrollRef}
                  className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto overscroll-contain p-3.5 xl:p-4"
                >
                  {detail.trapHeroes.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-6 leading-relaxed">
                      该海克斯通用性极佳，暂无高频选出且胜率大幅暴跌的英雄。
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {detail.trapHeroes.map((fit) => {
                        const h = heroes[fit.heroId]
                        if (!h) return null
                        return (
                          <button
                            key={fit.heroId}
                            onClick={() => onJumpToHero(fit.heroId)}
                            className="w-full p-2.5 rounded-lg bg-[#090f1b]/90 hover:bg-[#131d30] border border-rose-500/25 hover:border-rose-400/50 flex items-center justify-between gap-2 text-left cursor-pointer transition"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={h.avatarUrl}
                                alt={h.name}
                                className="w-8.5 h-8.5 rounded-lg border border-rose-500/35 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-foreground truncate">
                                  {h.name}
                                </div>
                                <div className="text-[11px] text-muted-foreground tabular-nums">
                                  持有样本 {fit.games.toLocaleString()} 局
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0 tabular-nums">
                              <div className="text-xs font-bold text-rose-400">
                                {(fit.deltaWinRate * 100).toFixed(1)}pp
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                平滑 {(fit.smoothedWinRate * 100).toFixed(1)}%
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </>
        ) : (
          <div className="p-6 text-xs text-muted-foreground flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <span>点击左侧任意海克斯查看天选适配英雄...</span>
          </div>
        )}
      </main>
    </div>
  )
}
