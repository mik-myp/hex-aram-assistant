import React, { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Crown, Search, Sparkles } from 'lucide-react'
import { matchesSearchQuery } from '@shared/pinyin'
import { RARITY_BADGE, RARITY_LABEL } from './HeroGuide'
import { TIER_STYLE } from './TierRadar'
import type { AugmentMeta, AugmentRarity, AugmentReverseDetail, HeroMeta } from '@shared/types'

interface AugmentDexProps {
  augments: Record<string, AugmentMeta>
  heroes: Record<string, HeroMeta>
  initialAugmentId?: string | null
  focusSeq?: number
  onJumpToHero: (heroId: string) => void
}

export const AugmentDex: React.FC<AugmentDexProps> = ({
  augments,
  heroes,
  initialAugmentId,
  focusSeq,
  onJumpToHero
}) => {
  const [rarity, setRarity] = useState<'all' | AugmentRarity>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(initialAugmentId || null)
  const [detail, setDetail] = useState<AugmentReverseDetail | null>(null)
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
      <aside className="w-92 shrink-0 border-r border-primary/18 bg-[#080e1a] flex flex-col h-full">
        <div className="p-3 space-y-2.5 border-b border-white/[0.06] bg-[#0a111f]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-primary/75 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜海克斯名 / 效果词 / 拼音 (如 zghs, 暴击)"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0f192b] border border-primary/20 text-xs text-foreground placeholder:text-[#7f93ad] focus:outline-none focus:border-primary/65 transition"
            />
          </div>

          <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#060b14] p-0.5 border border-white/[0.06]">
            {(
              [
                { key: 'all', label: '全部品阶' },
                { key: 'prismatic', label: '棱彩' },
                { key: 'gold', label: '黄金' },
                { key: 'silver', label: '白银' }
              ] as const
            ).map((r) => (
              <button
                key={r.key}
                onClick={() => setRarity(r.key)}
                className={`py-1 rounded-md text-2xs cursor-pointer transition ${
                  rarity === r.key
                    ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                    : 'text-muted-foreground hover:text-foreground hover:bg-white/[0.04]'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-3.5 py-1.5 text-[11px] text-muted-foreground border-b border-white/[0.05] bg-[#070c16] flex justify-between tabular-nums">
          <span>海克斯强化图鉴（共 {filteredList.length} 项）</span>
          <span>点击反查天选英雄</span>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-white/[0.045]">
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

      {/* Right Stage: Augment Reverse Fit Leaderboard */}
      <main className="flex-1 overflow-y-auto p-6 space-y-5 bg-[#060A12]">
        {detail ? (
          <>
            {/* Editorial Augment Dossier Banner */}
            <div
              className={`rounded-2xl p-5 flex flex-wrap items-center justify-between gap-5 ${
                detail.augment.rarity === 'prismatic'
                  ? 'rarity-frame-prismatic'
                  : detail.augment.rarity === 'gold'
                    ? 'rarity-frame-gold'
                    : 'rarity-frame-silver'
              }`}
            >
              <div className="flex items-start gap-4 max-w-3xl">
                {detail.augment.iconUrl && (
                  <img
                    src={detail.augment.iconUrl}
                    alt={detail.augment.name}
                    className="w-17 h-17 rounded-xl bg-black/55 p-1 border border-white/20 shadow-lg shrink-0"
                  />
                )}
                <div className="space-y-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="font-runeterra text-2xl font-bold text-[#F0E6D2] tracking-tight">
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
                  <p className="text-sm text-[#dce6f4] leading-relaxed">{detail.augment.desc}</p>
                </div>
              </div>

              <div className="flex items-center gap-5 bg-[#070c16]/85 px-5 py-3.5 rounded-xl border border-white/12 tabular-nums">
                <div>
                  <div className="text-[11px] text-muted-foreground">全英雄合并观测胜率</div>
                  <div className="text-xl font-bold text-accent mt-0.5">
                    {detail.avgWinRate === null
                      ? '暂无样本'
                      : `${(detail.avgWinRate * 100).toFixed(1)}%`}
                  </div>
                </div>
                <div className="h-9 w-px bg-white/10" />
                <div>
                  <div className="text-[11px] text-muted-foreground">总选取人次</div>
                  <div className="text-xl font-bold text-foreground mt-0.5">
                    {detail.totalPickGames.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* Best Abusers vs Worst Traps */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <section className="lg:col-span-7 hex-panel rounded-xl p-4.5 space-y-3.5">
                <div className="flex items-baseline justify-between gap-2 flex-wrap border-b border-white/[0.06] pb-2.5">
                  <h2 className="text-sm font-semibold text-[#F0E6D2] flex items-center gap-2">
                    <Crown className="w-4 h-4 text-accent" />
                    <span>Top 10 天选适配英雄（拿到直接质变 · 点击跳转英雄出装）</span>
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    按平滑胜率及相对英雄基准差排序，非选择收益；pp 为百分点
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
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
                            className={`text-xs font-bold w-5 text-center tabular-nums rounded py-0.5 ${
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
                                className={`text-[10px] px-1 rounded border ${TIER_STYLE[h.tier]}`}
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
              </section>

              <section className="lg:col-span-5 rounded-xl p-4.5 bg-gradient-to-b from-rose-950/24 via-[#0b1220] to-[#0b1220] border border-rose-500/28 space-y-3.5">
                <div className="flex items-center gap-2 border-b border-rose-500/15 pb-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  <h2 className="text-sm font-semibold text-rose-200">
                    千万慎拿 · 该海克斯避坑英雄榜
                  </h2>
                </div>

                {detail.trapHeroes.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 leading-relaxed">
                    该海克斯通用性极佳，暂无高频选出且胜率大幅暴跌的英雄。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {detail.trapHeroes.map((fit) => {
                      const h = heroes[fit.heroId]
                      if (!h) return null
                      return (
                        <button
                          key={fit.heroId}
                          onClick={() => onJumpToHero(fit.heroId)}
                          className="w-full p-2.5 rounded-lg bg-[#090f1b]/90 hover:bg-[#131d30] border border-rose-500/25 hover:border-rose-400/50 flex items-center justify-between gap-2 text-left cursor-pointer transition"
                        >
                          <div className="flex items-center gap-2.5">
                            <img
                              src={h.avatarUrl}
                              alt={h.name}
                              className="w-8.5 h-8.5 rounded-lg border border-rose-500/35"
                            />
                            <div>
                              <div className="text-xs font-semibold text-foreground">{h.name}</div>
                              <div className="text-[11px] text-muted-foreground tabular-nums">
                                持有样本 {fit.games.toLocaleString()} 局
                              </div>
                            </div>
                          </div>
                          <div className="text-right tabular-nums">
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
              </section>
            </div>
          </>
        ) : (
          <div className="text-xs text-muted-foreground flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <span>点击左侧任意海克斯查看天选适配英雄...</span>
          </div>
        )}
      </main>
    </div>
  )
}
