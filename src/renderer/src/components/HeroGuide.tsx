import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Layers, Link2, Package, Search, Shuffle, Sparkles } from 'lucide-react'
import { matchesSearchQuery } from '@shared/pinyin'
import { resolveHeroGuideShoe } from '@shared/heroGuideUtils'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { HeroGuideIdentity } from './HeroGuideIdentity'
import { HeroGuideHover } from './HeroGuideHover'
import { HeroArchetypeStrip } from './HeroArchetypeStrip'
import { HeroPivotBuilds } from './HeroPivotBuilds'
import { HeroItemCatalogPanel } from './HeroItemCatalogPanel'
import { HeroSynergySimulatorPanel } from './HeroSynergySimulatorPanel'
import type {
  AugmentMeta,
  AugmentVerdict,
  HeroAugmentStat,
  HeroDetailGuide,
  ItemMeta,
  MinSampleThreshold,
  UserPreferences
} from '@shared/types'

interface HeroGuideProps {
  guide: HeroDetailGuide
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  isFavorite: boolean
  minSampleThreshold?: MinSampleThreshold
  defaultItemStatScope?: 'all' | 'exclude-augment'
  onUpdatePrefs?: (patch: Partial<UserPreferences>) => void
  onToggleFavorite: () => void
  onOpenInAugmentDex: (augId: string) => void
}

export { RARITY_LABEL, RARITY_BADGE, VERDICT_STYLE } from './heroGuideStyles'
import { VERDICT_STYLE } from './heroGuideStyles'

type GuideViewTab = 'augments' | 'archetypes' | 'items' | 'combos' | 'pivots'
type AugmentStageFilter = 'all' | '1' | '2' | '3' | '4'

const STAGE_CONTEXT_COPY: Record<Exclude<AugmentStageFilter, 'all'>, string> = {
  '1': '第 1 轮（3级开局）：优先上浮任务/叠层/发育类成长卡，吃成装与大招的末轮卡顺延',
  '2': '第 2 轮（7级过渡）：兼顾前期叠层收益与中期小件战力，结合国服分轮实测重排',
  '3': '第 3 轮（11级发力）：爆发/倍增与成装联动卡开始发力，慢热任务卡下调',
  '4': '第 4 轮（15级决战）：即战爆发/倍增/大招刷新卡优先，末轮难叠满的成长卡明显下调'
}

const SAMPLE_THRESHOLD_OPTIONS: ReadonlyArray<{ value: MinSampleThreshold; label: string }> = [
  { value: 0, label: '全样本' },
  { value: 3000, label: '≥3k' },
  { value: 10000, label: '≥1w' },
  { value: 30000, label: '≥3w' }
]

function isValidMinSampleThreshold(val: number): val is MinSampleThreshold {
  return (
    val === 0 ||
    val === 200 ||
    val === 500 ||
    val === 1000 ||
    val === 3000 ||
    val === 10000 ||
    val === 30000
  )
}

function resolveStageSortScore(st: HeroAugmentStat, stage: AugmentStageFilter): number {
  if (stage === 'all') return st.smoothedWinRate
  const empirical = st.stageStats?.[stage]
  if (empirical) return empirical.winRate
  if (st.stageBias === 'early') {
    const shift = stage === '1' ? 0.018 : stage === '2' ? 0.008 : stage === '3' ? -0.008 : -0.02
    return st.smoothedWinRate + shift
  }
  if (st.stageBias === 'late') {
    const shift = stage === '1' ? -0.012 : stage === '2' ? -0.003 : stage === '3' ? 0.009 : 0.018
    return st.smoothedWinRate + shift
  }
  return st.smoothedWinRate
}

function getStageBadgeMeta(
  st: HeroAugmentStat,
  stage: AugmentStageFilter
): { text: string; cls: string } | null {
  if (stage === 'all') return null
  if (st.stageStats?.[stage]) {
    return {
      text: `第${stage}轮实测`,
      cls: 'bg-accent/15 text-accent border-accent/35'
    }
  }
  if (st.stageBias === 'early') {
    if (stage === '1') {
      return {
        text: '1轮黄金起手',
        cls: 'bg-emerald-500/18 text-emerald-300 border-emerald-400/40'
      }
    }
    if (stage === '2') {
      return {
        text: '前期成长佳',
        cls: 'bg-emerald-500/14 text-emerald-300 border-emerald-400/35'
      }
    }
    if (stage === '3') {
      return {
        text: '中后期偏慢',
        cls: 'bg-amber-500/14 text-amber-300 border-amber-400/35'
      }
    }
    return {
      text: '末轮难叠满',
      cls: 'bg-rose-500/16 text-rose-300 border-rose-400/35'
    }
  }
  if (st.stageBias === 'late') {
    if (stage === '1') {
      return {
        text: '1轮偏吃装',
        cls: 'bg-amber-500/14 text-amber-300 border-amber-400/35'
      }
    }
    if (stage === '3') {
      return {
        text: '3轮发力',
        cls: 'bg-emerald-500/14 text-emerald-300 border-emerald-400/35'
      }
    }
    if (stage === '4') {
      return {
        text: '末轮即战强',
        cls: 'bg-emerald-500/18 text-emerald-300 border-emerald-400/40'
      }
    }
  }
  return null
}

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
  minSampleThreshold = 0,
  defaultItemStatScope = 'all',
  onUpdatePrefs,
  onToggleFavorite,
  onOpenInAugmentDex
}) => {
  const [activeTab, setActiveTab] = useState<GuideViewTab>('augments')
  const [lastHeroId, setLastHeroId] = useState(guide.hero.id)
  const [query, setQuery] = useState('')
  const [stageFilter, setStageFilter] = useState<AugmentStageFilter>('all')
  const [localMinSample, setLocalMinSample] = useState<MinSampleThreshold>(minSampleThreshold)
  const [localDefaultScope, setLocalDefaultScope] = useState<'all' | 'exclude-augment'>(
    defaultItemStatScope
  )
  const [hoveredAug, setHoveredAug] = useState<HeroAugmentStat | null>(null)
  const [hoveredItem, setHoveredItem] = useState<ItemMeta | null>(null)

  useEffect(() => {
    setLocalMinSample(minSampleThreshold)
  }, [minSampleThreshold])

  useEffect(() => {
    setLocalDefaultScope(defaultItemStatScope)
  }, [defaultItemStatScope])

  const effectiveMinSample = localMinSample
  const effectiveDefaultScope = localDefaultScope

  const handleMinSampleChange = useCallback(
    (val: MinSampleThreshold): void => {
      setLocalMinSample(val)
      onUpdatePrefs?.({ minSampleThreshold: val })
    },
    [onUpdatePrefs]
  )

  const handleDefaultScopeChange = useCallback(
    (val: 'all' | 'exclude-augment'): void => {
      setLocalDefaultScope(val)
      onUpdatePrefs?.({ defaultItemStatScope: val })
    },
    [onUpdatePrefs]
  )

  if (lastHeroId !== guide.hero.id) {
    setLastHeroId(guide.hero.id)
    setActiveTab('augments')
    setStageFilter('all')
    setHoveredAug(null)
    setHoveredItem(null)
  }

  const augmentStatById = useMemo(() => {
    const map: Record<string, HeroAugmentStat> = {}
    for (const stat of guide.augments) map[stat.augmentId] = stat
    return map
  }, [guide.augments])

  const { columns, hiddenLowSampleCount, stageAnnotatedCount, rankDeltaById } = useMemo(() => {
    let hiddenCount = 0
    const matched = guide.augments.filter((st) => {
      const m = augments[st.augmentId]
      if (!m) return false
      const matchesText = matchesSearchQuery(query, {
        name: m.name,
        pinyinFull: m.pinyinFull,
        pinyinInitials: m.pinyinInitials,
        extraKeywords: m.desc
      })
      if (!matchesText) return false
      if (effectiveMinSample > 0 && st.games < effectiveMinSample) {
        hiddenCount += 1
        return false
      }
      return true
    })

    const buildRarityLists = (list: HeroAugmentStat[]) => ({
      prismatic: list.filter((s) => augments[s.augmentId]?.rarity === 'prismatic'),
      gold: list.filter((s) => augments[s.augmentId]?.rarity === 'gold'),
      silver: list.filter((s) => augments[s.augmentId]?.rarity === 'silver')
    })

    const baselineByRarity = buildRarityLists(
      [...matched].sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
    )
    const stageSorted = [...matched].sort(
      (a, b) => resolveStageSortScore(b, stageFilter) - resolveStageSortScore(a, stageFilter)
    )
    const stageByRarity = buildRarityLists(stageSorted)

    const rankDelta: Record<string, number> = {}
    if (stageFilter !== 'all') {
      for (const rarity of ['prismatic', 'gold', 'silver'] as const) {
        const baseIdx = new Map<string, number>()
        baselineByRarity[rarity].forEach((s, idx) => baseIdx.set(s.augmentId, idx))
        stageByRarity[rarity].forEach((s, idx) => {
          const prev = baseIdx.get(s.augmentId)
          if (prev !== undefined && prev !== idx) {
            rankDelta[s.augmentId] = prev - idx
          }
        })
      }
    }

    const annotated =
      stageFilter === 'all'
        ? 0
        : stageSorted.filter((st) => getStageBadgeMeta(st, stageFilter) !== null).length

    return {
      columns: stageByRarity,
      hiddenLowSampleCount: hiddenCount,
      stageAnnotatedCount: annotated,
      rankDeltaById: rankDelta
    }
  }, [guide.augments, augments, query, stageFilter, effectiveMinSample])

  const totalMatchingAugments =
    columns.prismatic.length + columns.gold.length + columns.silver.length
  const archetypeCount = guide.archetypes.length
  const itemCatalogCount =
    (guide.allItems ?? guide.situationalItems).length + guide.coreBuilds.length
  const comboCount = guide.augmentCombos?.length ?? 0
  const pivotCount = guide.augmentPivotBuilds.filter(
    (pivot) => augments[pivot.augmentId] && pivot.items.length > 0
  ).length

  const resolvedTab: GuideViewTab =
    activeTab === 'archetypes' && archetypeCount === 0
      ? 'augments'
      : activeTab === 'pivots' && pivotCount === 0
        ? 'augments'
        : activeTab === 'items' && itemCatalogCount === 0
          ? 'augments'
          : activeTab

  const { hero } = guide
  const primaryBuild = guide.coreBuilds[0]
  const resolvedShoe = resolveHeroGuideShoe(guide, items)
  const topShoe = resolvedShoe?.item ?? null
  const topQuickAugments = useMemo(
    () =>
      [...guide.augments]
        .filter(
          (st) =>
            Boolean(augments[st.augmentId]) &&
            (st.verdict === 'S+' || st.verdict === 'S') &&
            !st.lowSample
        )
        .sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
        .slice(0, 3),
    [guide.augments, augments]
  )

  const handleHoverAugmentById = useCallback(
    (augmentId: string | null): void => {
      setHoveredAug(augmentId ? (augmentStatById[augmentId] ?? null) : null)
    },
    [augmentStatById]
  )

  const augmentMatrixNode = useMemo(
    () => (
      <div className="flex-1 flex flex-col min-h-0 min-w-0">
        {(stageFilter !== 'all' || hiddenLowSampleCount > 0) && (
          <div className="px-4 py-1.5 xl:px-5 border-b border-primary/14 bg-[#0a1324] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
            <span className="text-[#d7e3f3]">
              {stageFilter !== 'all' ? STAGE_CONTEXT_COPY[stageFilter] : '当前显示全阶段综合排序'}
            </span>
            <div className="flex items-center gap-2.5 text-muted-foreground tabular-nums">
              {stageFilter !== 'all' && (
                <span className="text-accent font-medium">
                  已按第 {stageFilter} 轮重排 · {stageAnnotatedCount} 项含阶段标注
                </span>
              )}
              {hiddenLowSampleCount > 0 && (
                <span className="text-amber-300 font-medium">
                  已隐藏 {hiddenLowSampleCount} 项低样本（&lt;{' '}
                  {effectiveMinSample >= 10000
                    ? `${effectiveMinSample / 10000}w`
                    : effectiveMinSample >= 1000
                      ? `${effectiveMinSample / 1000}k`
                      : effectiveMinSample}
                  ）
                </span>
              )}
            </div>
          </div>
        )}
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
                className={`px-3 py-1.5 xl:px-3.5 xl:py-2 border-b border-white/[0.07] flex items-center justify-between text-xs font-semibold shrink-0 ${col.accent}`}
              >
                <span>{col.title}</span>
                <span className="text-[11px] text-muted-foreground font-normal tabular-nums">
                  {col.list.length} 项 · 悬停详览
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-white/[0.045]">
                {col.list.length === 0 && (
                  <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                    {query || effectiveMinSample > 0
                      ? '当前筛选下没有匹配的海克斯'
                      : '暂无该阶数据'}
                  </p>
                )}
                {col.list.map((st) => {
                  const m = augments[st.augmentId]
                  if (!m) return null
                  const isTrap = st.verdict === 'TRAP'
                  const stageRow = stageFilter !== 'all' ? st.stageStats?.[stageFilter] : undefined
                  const displayWr = stageRow ? stageRow.winRate : st.smoothedWinRate
                  const displayDelta = stageRow ? stageRow.deltaWinRate : st.deltaWinRate
                  const deltaPp = displayDelta * 100
                  const barWidth = Math.min(100, Math.max(8, Math.abs(deltaPp) * 14))
                  const stageBadge = getStageBadgeMeta(st, stageFilter)
                  const rankShift = stageFilter !== 'all' ? (rankDeltaById[st.augmentId] ?? 0) : 0
                  return (
                    <button
                      key={st.augmentId}
                      data-augment-row="1"
                      onMouseEnter={() => setHoveredAug(st)}
                      onMouseLeave={() => setHoveredAug(null)}
                      onClick={() => onOpenInAugmentDex(st.augmentId)}
                      className={`w-full px-2.5 py-2 xl:px-3.5 xl:py-2.5 text-left cursor-pointer transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary ${
                        isTrap ? 'bg-rose-950/15 hover:bg-rose-950/30' : 'hover:bg-[#111c30]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {m.iconUrl ? (
                          <img
                            src={m.iconUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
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
                            {stageBadge && (
                              <span
                                className={`text-[9.5px] px-1 py-0.2 rounded border shrink-0 font-semibold ${stageBadge.cls}`}
                              >
                                {stageBadge.text}
                              </span>
                            )}
                            {rankShift !== 0 && (
                              <span
                                title={`较全阶段排名${rankShift > 0 ? `上升 ${rankShift}` : `下降 ${Math.abs(rankShift)}`} 位`}
                                className={`text-[9.5px] font-mono font-semibold shrink-0 tabular-nums ${
                                  rankShift > 0 ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {rankShift > 0 ? `↑${rankShift}` : `↓${Math.abs(rankShift)}`}
                              </span>
                            )}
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
                            title={`单卡平滑胜率／相对英雄基准差（pp为百分点），非组合胜率或选择收益；样本${stageRow?.games ?? st.games}局${st.lowSample ? '，低样本' : ''}`}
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
                                {(displayWr * 100).toFixed(1)}%
                              </span>
                              <span
                                className={`w-13 text-right text-[11px] font-semibold ${
                                  displayDelta >= 0.015
                                    ? 'text-accent'
                                    : displayDelta <= -0.02
                                      ? 'text-rose-400'
                                      : 'text-muted-foreground'
                                }`}
                              >
                                {displayDelta >= 0 ? '+' : ''}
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
      </div>
    ),
    [
      columns,
      augments,
      query,
      stageFilter,
      effectiveMinSample,
      hiddenLowSampleCount,
      stageAnnotatedCount,
      rankDeltaById,
      onOpenInAugmentDex
    ]
  )

  const archetypeStageNode = useMemo(
    () => (
      <div className="flex-1 min-h-0 flex flex-col bg-[#060A12]">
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
    ),
    [hero.id, guide.archetypes, augments, items, handleHoverAugmentById, onOpenInAugmentDex]
  )

  const itemCatalogStageNode = useMemo(
    () => (
      <HeroItemCatalogPanel
        key={hero.id}
        guide={guide}
        augments={augments}
        items={items}
        minSampleThreshold={effectiveMinSample}
        defaultScope={effectiveDefaultScope}
        onChangeMinSample={handleMinSampleChange}
        onChangeDefaultScope={handleDefaultScopeChange}
        onHoverItem={setHoveredItem}
        onOpenInAugmentDex={onOpenInAugmentDex}
      />
    ),
    [
      hero.id,
      guide,
      augments,
      items,
      effectiveMinSample,
      effectiveDefaultScope,
      handleMinSampleChange,
      handleDefaultScopeChange,
      onOpenInAugmentDex
    ]
  )

  const comboStageNode = useMemo(
    () => (
      <section
        aria-label="英雄海克斯连招组合与联动试搭"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#060A12] p-4 xl:p-5 space-y-4"
      >
        <HeroSynergySimulatorPanel
          guide={guide}
          augments={augments}
          items={items}
          onHoverItem={setHoveredItem}
          onHoverAugment={handleHoverAugmentById}
          onOpenInAugmentDex={onOpenInAugmentDex}
        />
        {comboCount > 0 && (
          <>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground flex-wrap gap-2 pt-1 border-t border-white/[0.06]">
              <span>
                结合国服同局双海克斯实测与 HexBuddy 机制连招库，点击任意海克斯图标可跳转百科反查
              </span>
              <span className="tabular-nums">共 {comboCount} 组强力组合</span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {(guide.augmentCombos ?? []).map((combo) => {
                const [idA, idB] = combo.augmentIds
                const augA = augments[idA]
                const augB = augments[idB]
                if (!augA || !augB) return null
                return (
                  <div
                    key={`${idA}-${idB}`}
                    className="rounded-xl border border-white/[0.08] bg-[#0b1220] p-3.5 space-y-2.5 hover:border-primary/35 transition"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                            combo.source === 'cn-observed'
                              ? 'border-accent/40 bg-accent/14 text-accent'
                              : 'border-amber-400/40 bg-amber-500/14 text-amber-200'
                          }`}
                        >
                          {combo.source === 'cn-observed' ? '国服实测组合' : '黄金机制连招'}
                        </span>
                        {combo.comboName && (
                          <span className="text-xs font-bold text-[#F0E6D2]">
                            {combo.comboName}
                          </span>
                        )}
                      </div>
                      {combo.winRate !== undefined && combo.games !== undefined && (
                        <div className="flex items-center gap-2 text-xs tabular-nums">
                          <span className="font-bold text-accent">
                            {(combo.winRate * 100).toFixed(1)}%
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {combo.games.toLocaleString()} 局
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {[augA, augB].map((aug, idx) => (
                        <React.Fragment key={aug.id}>
                          <button
                            type="button"
                            onClick={() => onOpenInAugmentDex(aug.id)}
                            onMouseEnter={() => handleHoverAugmentById(aug.id)}
                            onMouseLeave={() => handleHoverAugmentById(null)}
                            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#070c16] px-2.5 py-1.5 hover:border-accent/45 cursor-pointer transition"
                          >
                            {aug.iconUrl && (
                              <img
                                src={aug.iconUrl}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                className="size-7 rounded bg-black/50 p-0.5 border border-white/15 shrink-0"
                              />
                            )}
                            <span className="text-xs font-semibold text-foreground">
                              {aug.name}
                            </span>
                          </button>
                          {idx === 0 && (
                            <span className="text-xs font-bold text-primary/70">+</span>
                          )}
                        </React.Fragment>
                      ))}
                    </div>

                    {combo.desc && (
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        {combo.desc}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </section>
    ),
    [guide, comboCount, augments, items, onOpenInAugmentDex, handleHoverAugmentById]
  )

  const pivotStageNode = useMemo(
    () => (
      <div className="flex-1 min-h-0 flex flex-col bg-[#060A12]">
        <HeroPivotBuilds
          key={hero.id}
          pivots={guide.augmentPivotBuilds}
          augments={augments}
          items={items}
          onHoverItem={setHoveredItem}
          onHoverAugment={handleHoverAugmentById}
        />
      </div>
    ),
    [hero.id, guide.augmentPivotBuilds, augments, items, handleHoverAugmentById]
  )

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#060A12] relative">
      {/* 1. Compact Hero Tactical Dossier Header + Core Build Blueprint */}
      <div className="hex-dossier-banner px-4 py-2.5 xl:px-5 xl:py-3 border-b border-primary/18 shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src={hero.avatarUrl}
            alt={hero.name}
            className="w-12 h-12 rounded-xl border border-primary/60 object-cover shadow-[0_0_20px_rgba(200,170,110,0.16)] shrink-0"
          />
          <HeroGuideIdentity
            hero={hero}
            bestSpellLabel={guide.bestSpells[0]?.label}
            skillBalance={guide.skillBalance}
            skillOrders={guide.skillOrders}
            isFavorite={isFavorite}
            onToggleFavorite={onToggleFavorite}
          />
        </div>

        {(topQuickAugments.length > 0 || topShoe || primaryBuild) && (
          <div className="flex flex-wrap items-center gap-2">
            {topQuickAugments.length > 0 && (
              <div
                aria-label="必追海克斯速览"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0d1627] border border-accent/25"
              >
                <span className="text-[10px] font-medium text-accent/90 shrink-0">必追</span>
                <div className="flex items-center gap-1">
                  {topQuickAugments.map((st) => {
                    const meta = augments[st.augmentId]
                    if (!meta) return null
                    const deltaPct = (st.deltaWinRate * 100).toFixed(1)
                    return (
                      <button
                        key={st.augmentId}
                        type="button"
                        onClick={() => onOpenInAugmentDex(st.augmentId)}
                        onMouseEnter={() => setHoveredAug(st)}
                        onMouseLeave={() => setHoveredAug(null)}
                        title={`${meta.name} · 胜率 ${(st.smoothedWinRate * 100).toFixed(1)}%（${st.deltaWinRate >= 0 ? '+' : ''}${deltaPct}%）`}
                        className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#070c16] px-1.5 py-0.5 text-[11px] text-[#E6EEF8] hover:border-accent/55 cursor-pointer transition"
                      >
                        {meta.iconUrl && (
                          <img
                            src={meta.iconUrl}
                            alt=""
                            className="w-4 h-4 rounded-sm shrink-0 bg-black/50"
                          />
                        )}
                        <span className="max-w-[68px] truncate font-medium">{meta.name}</span>
                        <span className="text-[10px] font-bold text-accent tabular-nums">
                          {st.deltaWinRate >= 0 ? '+' : ''}
                          {deltaPct}%
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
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
      <div className="px-4 py-1.5 xl:px-5 xl:py-2 border-b border-primary/16 bg-[#080e1a] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <Tabs value={resolvedTab} onValueChange={(val) => setActiveTab(val as GuideViewTab)}>
          <TabsList aria-label="英雄攻略视图切换">
            <TabsTrigger value="augments">
              <Sparkles />
              <span>海克斯强化</span>
              <span className="text-[11px] opacity-75 tabular-nums">{totalMatchingAugments}</span>
            </TabsTrigger>

            {archetypeCount > 0 && (
              <TabsTrigger value="archetypes">
                <Layers />
                <span>流派参考</span>
                <span className="text-[11px] opacity-75 tabular-nums">{archetypeCount}</span>
              </TabsTrigger>
            )}

            {itemCatalogCount > 0 && (
              <TabsTrigger value="items">
                <Package />
                <span>装备顺位</span>
              </TabsTrigger>
            )}

            <TabsTrigger value="combos">
              <Link2 />
              <span>连招与试搭</span>
              {comboCount > 0 && (
                <span className="text-[11px] opacity-75 tabular-nums">{comboCount}</span>
              )}
            </TabsTrigger>

            {pivotCount > 0 && (
              <TabsTrigger value="pivots">
                <Shuffle />
                <span>特定海克斯变阵首件</span>
                <span className="text-[11px] opacity-75 tabular-nums">{pivotCount}</span>
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          {resolvedTab === 'augments' ? (
            <>
              <ToggleGroup
                value={[stageFilter]}
                onValueChange={(vals) => {
                  const next = vals[0] as AugmentStageFilter | undefined
                  if (next) setStageFilter(next)
                }}
                className="bg-[#060b14] p-0.5 border border-white/[0.06]"
              >
                <ToggleGroupItem value="all" className="px-1.5 py-0.5 text-[11px]">
                  全阶段
                </ToggleGroupItem>
                <ToggleGroupItem value="1" className="px-1.5 py-0.5 text-[11px]">
                  1轮
                </ToggleGroupItem>
                <ToggleGroupItem value="2" className="px-1.5 py-0.5 text-[11px]">
                  2轮
                </ToggleGroupItem>
                <ToggleGroupItem value="3" className="px-1.5 py-0.5 text-[11px]">
                  3轮
                </ToggleGroupItem>
                <ToggleGroupItem value="4" className="px-1.5 py-0.5 text-[11px]">
                  4轮
                </ToggleGroupItem>
              </ToggleGroup>

              <ToggleGroup
                value={[String(effectiveMinSample)]}
                onValueChange={(vals) => {
                  const v = Number(vals[0])
                  if (isValidMinSampleThreshold(v)) {
                    handleMinSampleChange(v)
                  }
                }}
                className="bg-[#060b14] p-0.5 border border-white/[0.06]"
              >
                {SAMPLE_THRESHOLD_OPTIONS.map((opt) => (
                  <ToggleGroupItem
                    key={opt.value}
                    value={String(opt.value)}
                    className="px-1.5 py-0.5 text-[11px]"
                  >
                    {opt.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              <div className="relative w-44 xl:w-52">
                <Search className="size-3.5 text-primary/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="筛海克斯 / 拼音 (zghs)"
                  className="h-7 pl-8 pr-2.5 border-primary/22 placeholder:text-[#7f93ad]"
                />
              </div>
            </>
          ) : resolvedTab === 'items' ? null : (
            <span className="text-[11px] text-muted-foreground">
              {resolvedTab === 'archetypes'
                ? '单卡启动即变阵，悬停图标可看完整效果'
                : '每行均为替代首件方案，悬停装备可看属性详情'}
            </span>
          )}
        </div>
      </div>

      <HeroGuideHover hoveredAug={hoveredAug} hoveredItem={hoveredItem} augments={augments} />

      {/* 3. Full-Height Stage: 3-Column Augment Matrix OR Dedicated Archetype / Item / Combo / Pivot Stage */}
      {resolvedTab === 'augments'
        ? augmentMatrixNode
        : resolvedTab === 'archetypes'
          ? archetypeStageNode
          : resolvedTab === 'items'
            ? itemCatalogStageNode
            : resolvedTab === 'combos'
              ? comboStageNode
              : pivotStageNode}
    </div>
  )
}
