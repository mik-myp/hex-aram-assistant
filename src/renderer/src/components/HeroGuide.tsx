import React, { useMemo, useState } from 'react'
import { ArrowRight, Layers, Search, Shuffle, Sparkles } from 'lucide-react'
import { matchesSearchQuery } from '@shared/pinyin'
import { resolveHeroGuideShoe } from '@shared/heroGuideUtils'
import { HeroGuideIdentity } from './HeroGuideIdentity'
import { HeroGuideHover } from './HeroGuideHover'
import { HeroArchetypeStrip } from './HeroArchetypeStrip'
import { HeroPivotBuilds } from './HeroPivotBuilds'
import type {
  AugmentMeta,
  AugmentVerdict,
  HeroAugmentStat,
  HeroDetailGuide,
  ItemMeta
} from '@shared/types'

interface HeroGuideProps {
  guide: HeroDetailGuide
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  isFavorite: boolean
  onToggleFavorite: () => void
  onOpenInAugmentDex: (augId: string) => void
}

export { RARITY_LABEL, RARITY_BADGE, VERDICT_STYLE } from './heroGuideStyles'
import { VERDICT_STYLE } from './heroGuideStyles'

type GuideViewTab = 'augments' | 'archetypes' | 'pivots'

const SHORT_VERDICT: Record<AugmentVerdict, string> = {
  'S+': 'S+ 参考',
  S: 'S 优选',
  A: 'A 可用',
  B: 'B 备选',
  TRAP: '避坑'
}

export const HeroGuide: React.FC<HeroGuideProps> = ({
  guide,
  augments,
  items,
  isFavorite,
  onToggleFavorite,
  onOpenInAugmentDex
}) => {
  const [activeTab, setActiveTab] = useState<GuideViewTab>('augments')
  const [lastHeroId, setLastHeroId] = useState(guide.hero.id)
  const [query, setQuery] = useState('')
  const [hoveredAug, setHoveredAug] = useState<HeroAugmentStat | null>(null)
  const [hoveredItem, setHoveredItem] = useState<ItemMeta | null>(null)

  if (lastHeroId !== guide.hero.id) {
    setLastHeroId(guide.hero.id)
    setActiveTab('augments')
    setHoveredAug(null)
    setHoveredItem(null)
  }

  const augmentStatById = useMemo(() => {
    const map: Record<string, HeroAugmentStat> = {}
    for (const stat of guide.augments) map[stat.augmentId] = stat
    return map
  }, [guide.augments])

  const columns = useMemo(() => {
    const filtered = guide.augments.filter((st) => {
      const m = augments[st.augmentId]
      if (!m) return false
      return matchesSearchQuery(query, {
        name: m.name,
        pinyinFull: m.pinyinFull,
        pinyinInitials: m.pinyinInitials,
        extraKeywords: m.desc
      })
    })
    return {
      prismatic: filtered.filter((s) => augments[s.augmentId]?.rarity === 'prismatic'),
      gold: filtered.filter((s) => augments[s.augmentId]?.rarity === 'gold'),
      silver: filtered.filter((s) => augments[s.augmentId]?.rarity === 'silver')
    }
  }, [guide.augments, augments, query])

  const totalMatchingAugments =
    columns.prismatic.length + columns.gold.length + columns.silver.length
  const archetypeCount = guide.archetypes.length
  const pivotCount = guide.augmentPivotBuilds.filter(
    (pivot) => augments[pivot.augmentId] && pivot.items.length > 0
  ).length

  const resolvedTab: GuideViewTab =
    activeTab === 'archetypes' && archetypeCount === 0
      ? 'augments'
      : activeTab === 'pivots' && pivotCount === 0
        ? 'augments'
        : activeTab

  const { hero } = guide
  const primaryBuild = guide.coreBuilds[0]
  const resolvedShoe = resolveHeroGuideShoe(guide, items)
  const topShoe = resolvedShoe?.item ?? null

  const handleHoverAugmentById = (augmentId: string | null): void => {
    setHoveredAug(augmentId ? (augmentStatById[augmentId] ?? null) : null)
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#060A12] relative">
      {/* 1. Compact Hero Tactical Dossier Header + Core Build Blueprint */}
      <div className="hex-dossier-banner px-5 py-3 border-b border-primary/18 shrink-0 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src={hero.avatarUrl}
            alt={hero.name}
            className="w-12 h-12 rounded-xl border border-primary/60 object-cover shadow-[0_0_20px_rgba(200,170,110,0.16)] shrink-0"
          />
          <HeroGuideIdentity
            hero={hero}
            bestSpellLabel={guide.bestSpells[0]?.label}
            isFavorite={isFavorite}
            onToggleFavorite={onToggleFavorite}
          />
        </div>

        {(topShoe || primaryBuild) && (
          <div className="flex flex-wrap items-center gap-2">
            {topShoe && (
              <div
                onMouseEnter={() => setHoveredItem(topShoe)}
                onMouseLeave={() => setHoveredItem(null)}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#0d1627] border border-primary/20 hover:border-primary/45 transition cursor-help"
              >
                <span className="text-[10px] font-medium text-muted-foreground">鞋履</span>
                <img
                  src={topShoe.iconUrl}
                  alt={topShoe.name}
                  className="w-6 h-6 rounded border border-primary/30"
                />
                <span className="text-xs font-medium text-[#dde6f2]">
                  {topShoe.name}
                  {!resolvedShoe?.observed ? ' · 常规流派参考鞋（待国服样本补齐）' : ''}
                </span>
              </div>
            )}

            {primaryBuild && (
              <div className="flex items-center gap-1.5 flex-wrap bg-[#0d1627] px-3 py-1.5 rounded-lg border border-primary/24">
                <span className="text-[10px] font-medium text-primary/90 mr-0.5">核心路线</span>
                {primaryBuild.items.map((iid, idx) => {
                  const im = items[iid]
                  if (!im) return null
                  return (
                    <React.Fragment key={`${iid}-${idx}`}>
                      <div
                        onMouseEnter={() => setHoveredItem(im)}
                        onMouseLeave={() => setHoveredItem(null)}
                        className="flex items-center gap-1.5 cursor-help group"
                      >
                        <img
                          src={im.iconUrl}
                          alt={im.name}
                          className="w-6 h-6 rounded border border-primary/35 group-hover:border-accent/60 transition"
                        />
                        <span className="text-xs font-medium text-foreground group-hover:text-secondary-foreground transition">
                          {im.name}
                        </span>
                      </div>
                      {idx < primaryBuild.items.length - 1 && (
                        <ArrowRight className="w-3 h-3 text-primary/50 shrink-0" />
                      )}
                    </React.Fragment>
                  )
                })}
                <span className="ml-1 pl-2 border-l border-white/10 text-xs text-accent font-bold tabular-nums">
                  {(primaryBuild.winRate * 100).toFixed(1)}%
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Unified View Switcher Bar (Full vertical stage for each view) */}
      <div className="px-5 py-2 border-b border-primary/16 bg-[#080e1a] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div
          role="tablist"
          aria-label="英雄攻略视图切换"
          className="inline-flex items-center gap-1 rounded-lg border border-primary/20 bg-[#0d1626] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={resolvedTab === 'augments'}
            onClick={() => setActiveTab('augments')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs transition cursor-pointer ${
              resolvedTab === 'augments'
                ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                : 'text-[#b5c2d4] hover:text-foreground'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>海克斯强化</span>
            <span className="text-[11px] opacity-75 tabular-nums">{totalMatchingAugments}</span>
          </button>

          {archetypeCount > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'archetypes'}
              onClick={() => setActiveTab('archetypes')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs transition cursor-pointer ${
                resolvedTab === 'archetypes'
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'text-[#b5c2d4] hover:text-foreground'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>流派参考</span>
              <span className="text-[11px] opacity-75 tabular-nums">{archetypeCount}</span>
            </button>
          )}

          {pivotCount > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'pivots'}
              onClick={() => setActiveTab('pivots')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs transition cursor-pointer ${
                resolvedTab === 'pivots'
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'text-[#b5c2d4] hover:text-foreground'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>特定海克斯变阵首件</span>
              <span className="text-[11px] opacity-75 tabular-nums">{pivotCount}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          {resolvedTab === 'augments' ? (
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-primary/75 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛海克斯 / 拼音 (zghs)"
                className="w-full pl-8 pr-2.5 py-1 rounded-lg bg-[#0d1626] border border-primary/22 text-xs text-foreground placeholder:text-[#7f93ad] focus:outline-none focus:border-primary/65 transition"
              />
            </div>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              {resolvedTab === 'archetypes'
                ? '单卡启动即变阵，悬停图标可看完整效果'
                : '每行均为替代首件方案，悬停装备可看属性详情'}
            </span>
          )}
        </div>
      </div>

      <HeroGuideHover hoveredAug={hoveredAug} hoveredItem={hoveredItem} augments={augments} />

      {/* 3. Full-Height Stage: 3-Column Augment Matrix OR Dedicated Archetype / Pivot Stage */}
      {resolvedTab === 'augments' ? (
        <div
          aria-label="英雄海克斯推荐"
          className="flex-1 grid grid-cols-3 divide-x divide-primary/14 min-h-0 min-w-0"
        >
          {(
            [
              {
                key: 'prismatic',
                title: '棱彩阶强化',
                bar: 'bg-gradient-to-r from-purple-400 via-fuchsia-300 to-cyan-300',
                accent: 'text-purple-200 bg-[#0d1324]',
                list: columns.prismatic
              },
              {
                key: 'gold',
                title: '黄金阶强化',
                bar: 'bg-gradient-to-r from-amber-400 via-[#e8d29d] to-amber-500/60',
                accent: 'text-[#f0d9a8] bg-[#0d1322]',
                list: columns.gold
              },
              {
                key: 'silver',
                title: '白银阶强化',
                bar: 'bg-gradient-to-r from-slate-300 via-slate-400 to-slate-500/50',
                accent: 'text-slate-200 bg-[#0c1220]',
                list: columns.silver
              }
            ] as const
          ).map((col) => (
            <section
              key={col.key}
              aria-label={col.title}
              className="flex min-h-0 min-w-0 flex-col bg-[#070b14]"
            >
              <div className={`h-0.5 w-full shrink-0 ${col.bar}`} />
              <div
                className={`px-3.5 py-2 border-b border-white/[0.07] flex items-center justify-between text-xs font-semibold shrink-0 ${col.accent}`}
              >
                <span>{col.title}</span>
                <span className="text-[11px] text-muted-foreground font-normal tabular-nums">
                  {col.list.length} 项 · 悬停详览
                </span>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.045]">
                {col.list.length === 0 && (
                  <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                    {query ? '没有匹配的海克斯' : '暂无该阶数据'}
                  </p>
                )}
                {col.list.map((st) => {
                  const m = augments[st.augmentId]
                  if (!m) return null
                  const isTrap = st.verdict === 'TRAP'
                  const deltaPp = st.deltaWinRate * 100
                  const barWidth = Math.min(100, Math.max(8, Math.abs(deltaPp) * 14))
                  return (
                    <button
                      key={st.augmentId}
                      data-augment-row="1"
                      onMouseEnter={() => setHoveredAug(st)}
                      onMouseLeave={() => setHoveredAug(null)}
                      onClick={() => onOpenInAugmentDex(st.augmentId)}
                      className={`w-full px-3.5 py-2.5 text-left cursor-pointer transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary ${
                        isTrap ? 'bg-rose-950/15 hover:bg-rose-950/30' : 'hover:bg-[#111c30]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {m.iconUrl ? (
                          <img
                            src={m.iconUrl}
                            alt=""
                            loading="lazy"
                            className={`w-8 h-8 rounded-md bg-black/50 p-0.5 border shrink-0 ${
                              isTrap ? 'border-rose-500/35' : 'border-white/15'
                            }`}
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-md bg-black/40 border border-white/10 shrink-0" />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`min-w-0 flex-1 text-xs font-semibold truncate ${
                                isTrap ? 'text-rose-200' : 'text-foreground'
                              }`}
                            >
                              {m.name}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.2 rounded border shrink-0 font-semibold ${
                                VERDICT_STYLE[st.verdict]
                              }`}
                            >
                              {SHORT_VERDICT[st.verdict]}
                            </span>
                          </div>

                          <div
                            className="mt-1.5 flex items-center justify-between gap-2 tabular-nums"
                            title={`单卡平滑胜率／相对英雄基准差（pp为百分点），非组合胜率或选择收益；样本${st.games}局${st.lowSample ? '，低样本' : ''}`}
                          >
                            <div className="flex-1 h-1 rounded-full bg-white/[0.06] overflow-hidden max-w-24">
                              <div
                                style={{ width: `${barWidth}%` }}
                                className={`h-full rounded-full ${
                                  isTrap || deltaPp <= -2
                                    ? 'bg-rose-400/80'
                                    : deltaPp >= 1.5
                                      ? 'bg-accent/85'
                                      : 'bg-primary/65'
                                }`}
                              />
                            </div>
                            <div className="flex items-center gap-2 text-xs shrink-0">
                              <span className="text-[#dce5f2] font-semibold">
                                {(st.smoothedWinRate * 100).toFixed(1)}%
                              </span>
                              <span
                                className={`w-13 text-right text-[11px] font-semibold ${
                                  st.deltaWinRate >= 0.015
                                    ? 'text-accent'
                                    : st.deltaWinRate <= -0.02
                                      ? 'text-rose-400'
                                      : 'text-muted-foreground'
                                }`}
                              >
                                {st.deltaWinRate >= 0 ? '+' : ''}
                                {deltaPp.toFixed(1)}pp
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      ) : resolvedTab === 'archetypes' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#060A12]">
          <HeroArchetypeStrip
            key={hero.id}
            archetypes={guide.archetypes}
            augments={augments}
            items={items}
            onHoverItem={setHoveredItem}
            onHoverAugment={handleHoverAugmentById}
            onOpenInAugmentDex={onOpenInAugmentDex}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#060A12]">
          <HeroPivotBuilds
            key={hero.id}
            pivots={guide.augmentPivotBuilds}
            augments={augments}
            items={items}
            onHoverItem={setHoveredItem}
            onHoverAugment={handleHoverAugmentById}
          />
        </div>
      )}
    </div>
  )
}
