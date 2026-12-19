import { HeroArchetypeStrip } from './HeroArchetypeStrip'
import { HeroGuideHover } from './HeroGuideHover'
import React, { useMemo, useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import { matchesSearchQuery } from '@shared/pinyin'
import { HeroGuideIdentity } from './HeroGuideIdentity'
import { resolveHeroGuideShoe } from '@shared/heroGuideUtils'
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

import { RARITY_LABEL, RARITY_BADGE, VERDICT_STYLE } from './heroGuideStyles'
export { RARITY_LABEL, RARITY_BADGE, VERDICT_STYLE } from './heroGuideStyles'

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
  const [query, setQuery] = useState('')
  const [hoveredAug, setHoveredAug] = useState<HeroAugmentStat | null>(null)
  const [hoveredItem, setHoveredItem] = useState<ItemMeta | null>(null)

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

  const { hero } = guide
  const primaryBuild = guide.coreBuilds[0]
  const resolvedShoe = resolveHeroGuideShoe(guide, items)
  const topShoe = resolvedShoe?.item ?? null

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#070B12] relative">
      {/* 1. Unified Compact Hero & Core Build Top Strip */}
      <div className="px-5 py-3.5 border-b border-[#C8AA6E]/20 bg-[#0B111E] flex flex-wrap items-center justify-between gap-4 shrink-0">
        {/* Left: Hero Summary */}
        <div className="flex items-center gap-3">
          <img
            src={hero.avatarUrl}
            alt={hero.name}
            className="w-12 h-12 rounded-lg border border-[#C8AA6E]/60 object-cover"
          />
          <div>
            <HeroGuideIdentity
              hero={hero}
              bestSpellLabel={guide.bestSpells[0]?.label}
              isFavorite={isFavorite}
              onToggleFavorite={onToggleFavorite}
            />

          </div>
        </div>

        {/* Right: Single-Line Core Equipment Strip (Hover for New-Item Details!) */}
        <div className="flex items-center gap-2 flex-wrap">
          {topShoe && (
            <div
              onMouseEnter={() => setHoveredItem(topShoe)}
              onMouseLeave={() => setHoveredItem(null)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#121D30] border border-[#C8AA6E]/25 cursor-help"
            >
              <img src={topShoe.iconUrl} alt={topShoe.name} className="w-6 h-6 rounded" />
              <span className="text-xs text-[#C8C1B2]">{topShoe.name}{!resolvedShoe?.observed ? ' · 常规流派参考鞋（待国服样本补齐）' : ''}</span>
            </div>
          )}

          {primaryBuild && (
            <div className="flex items-center gap-1.5 bg-[#10192A] px-3 py-1.5 rounded border border-[#C8AA6E]/30">
              {primaryBuild.items.map((iid, idx) => {
                const im = items[iid]
                if (!im) return null
                return (
                  <React.Fragment key={`${iid}-${idx}`}>
                    <div
                      onMouseEnter={() => setHoveredItem(im)}
                      onMouseLeave={() => setHoveredItem(null)}
                      className="flex items-center gap-1.5 cursor-help"
                    >
                      <img src={im.iconUrl} alt={im.name} className="w-6 h-6 rounded border border-[#C8AA6E]/35" />
                      <span className="text-xs font-medium text-[#F0E6D2]">{im.name}</span>
                    </div>
                    {idx < primaryBuild.items.length - 1 && (
                      <ArrowRight className="w-3 h-3 text-[#C8AA6E]/60" />
                    )}
                  </React.Fragment>
                )
              })}
              <span className="ml-1.5 text-[11px] text-[#0AC8B9] font-semibold tabular-nums">
                {(primaryBuild.winRate * 100).toFixed(1)}%
              </span>
            </div>
          )}

          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛海克斯 / 拼音 (zghs)"
              className="w-full pl-8 pr-2.5 py-1.5 rounded bg-[#131E30] border border-input text-xs text-foreground placeholder:text-[#8ea0b8] focus:outline-none focus:border-primary"
            />
          </div>
        </div>
      </div>

      <HeroGuideHover hoveredAug={hoveredAug} hoveredItem={hoveredItem} augments={augments} />

      <div aria-label="英雄海克斯推荐" className="flex-1 min-h-0 overflow-y-auto">
        <HeroArchetypeStrip archetypes={guide.archetypes} augments={augments} />
        {guide.augmentPivotBuilds.length > 0 && (
          <section aria-label="特定海克斯变阵首件" className="border-b border-[#C8AA6E]/20 px-5 py-3 space-y-2">
            <h2 className="text-xs font-semibold text-secondary-foreground">特定海克斯变阵首件</h2>
            <p className="text-xs text-muted-foreground">各路线首件（择一），不是连续购买顺序。</p>
            {guide.augmentPivotBuilds.map(pivot => {
              const augment = augments[pivot.augmentId]
              if (!augment || !pivot.items.length) return null
              return <div key={pivot.augmentId} className="text-xs leading-relaxed">
                <div className="font-medium text-secondary-foreground">{augment.name}</div>
                <ul className="mt-1 space-y-1 text-muted-foreground">
                  {pivot.items.map((item, index) => <li key={`${item.style}-${item.itemId}-${index}`}>
                    {item.style || '未分流派'}：{item.name}{item.lowSample ? ' · 低样本' : ''}
                  </li>)}
                </ul>
              </div>
            })}
          </section>
        )}
        {(
          [
            {
              key: 'prismatic',
              title: '棱彩阶强化',
              accent: 'text-purple-300 border-b-purple-400/40 bg-purple-950/15',
              list: columns.prismatic
            },
            {
              key: 'gold',
              title: '黄金阶强化',
              accent: 'text-amber-300 border-b-amber-400/40 bg-amber-950/15',
              list: columns.gold
            },
            {
              key: 'silver',
              title: '白银阶强化',
              accent: 'text-slate-200 border-b-slate-400/40 bg-slate-800/20',
              list: columns.silver
            }
          ] as const
        ).map((col) => (
          <section key={col.key} aria-label={col.title} className="border-b border-[#C8AA6E]/15">
            <div
              className={`px-3.5 py-2.5 border-b flex items-center justify-between text-xs font-semibold shrink-0 ${col.accent}`}
            >
              <span>{col.title}</span>
              <span className="text-2xs text-muted-foreground font-normal tabular-nums">
                {col.list.length} 项 · 悬停看效果
              </span>
            </div>

            <div className="divide-y divide-white/6">
              {col.list.map((st) => {
                const m = augments[st.augmentId]
                if (!m) return null
                const isTrap = st.verdict === 'TRAP'
                return (
                  <button
                    key={st.augmentId}
                    onMouseEnter={() => setHoveredAug(st)}
                    onMouseLeave={() => setHoveredAug(null)}
                    onClick={() => onOpenInAugmentDex(st.augmentId)}
                    className={`w-full min-h-11 px-3.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition ${
                      isTrap
                        ? 'bg-rose-950/12 hover:bg-rose-950/28'
                        : 'hover:bg-[#142238]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {m.iconUrl ? (
                        <img
                          src={m.iconUrl}
                          alt=""
                          loading="lazy"
                          className="w-7 h-7 rounded bg-black/50 p-0.5 border border-white/15 shrink-0"
                        />
                      ) : (
                        <div className="w-7 h-7 rounded bg-black/40 shrink-0" />
                      )}
                      <span
                        className={`text-xs font-medium truncate ${
                          isTrap ? 'text-rose-200' : 'text-foreground'
                        }`}
                      >
                        {m.name}
                      </span>
                      <span
                        className={`text-2xs px-1.5 py-0.2 rounded border shrink-0 font-medium ${
                          VERDICT_STYLE[st.verdict]
                        }`}
                      >
                        {SHORT_VERDICT[st.verdict]}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 tabular-nums text-xs"
                      title={`单卡平滑胜率／相对英雄基准差（pp为百分点），非组合胜率或选择收益；样本${st.games}局${st.lowSample ? '，低样本' : ''}`}>
                      <span className="text-foreground font-semibold">
                        {(st.smoothedWinRate * 100).toFixed(1)}%
                      </span>
                      <span
                        className={`w-12 text-right text-2xs font-semibold ${
                          st.deltaWinRate >= 0.015
                            ? 'text-accent'
                            : st.deltaWinRate <= -0.02
                              ? 'text-rose-400'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {st.deltaWinRate >= 0 ? '+' : ''}
                        {(st.deltaWinRate * 100).toFixed(1)}pp
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
