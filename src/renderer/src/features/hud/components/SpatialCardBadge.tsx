import React from 'react'
import { Crown, Dices, Sparkles } from 'lucide-react'
import type { PickDiscrepancyHint } from '@shared/hudPickExplanation'
import type { AugmentMeta, HudDensityMode, OverlayOpacityMode, TacticalAdvice } from '@shared/types'

interface SpatialCardBadgeProps {
  meta: AugmentMeta
  ev: NonNullable<TacticalAdvice['situationalCandidates'][number]>
  isBest: boolean
  isTrap: boolean
  isDreamAlternative?: boolean
  secondaryHighlightKind?: 'dream' | 'high-wr' | null
  hasDreamAlternative?: boolean
  pickHint?: PickDiscrepancyHint | null
  opacityMode: OverlayOpacityMode
  densityMode: HudDensityMode
}

function formatSampleTag(statistics: SpatialCardBadgeProps['ev']['statistics']): {
  text: string
  tone: string
} {
  if (!statistics) {
    return { text: '暂无样本', tone: 'text-amber-300/90 bg-amber-500/15' }
  }
  const sampleGames = statistics.games
  const numStr = sampleGames >= 1000 ? `${(sampleGames / 1000).toFixed(1)}k场` : `${sampleGames}场`
  if (statistics.lowSample) {
    return { text: `${numStr}·低样本`, tone: 'text-amber-300/95 bg-amber-500/15' }
  }
  return { text: numStr, tone: 'text-[#94A3B8] bg-white/10' }
}

export const SpatialCardBadge: React.FC<SpatialCardBadgeProps> = ({
  meta,
  ev,
  isBest,
  isTrap,
  isDreamAlternative = false,
  secondaryHighlightKind = null,
  hasDreamAlternative = false,
  pickHint = null,
  opacityMode,
  densityMode
}) => {
  isBest = isBest && ev.isRecommendedPick && !ev.excluded && !ev.referenceOnly
  const resolvedSecondaryKind =
    !isBest && !isTrap && !ev.excluded
      ? (secondaryHighlightKind ?? (isDreamAlternative ? 'dream' : null))
      : null
  const hasSecondaryHighlight = resolvedSecondaryKind !== null
  const surfaceClass =
    opacityMode === 'clear'
      ? isBest
        ? 'bg-[#05151E]/72 border-2 border-[#0AC8B9]'
        : isTrap
          ? 'bg-[#1D0810]/72 border border-rose-500/80'
          : hasSecondaryHighlight
            ? 'bg-[#171207]/76 border-2 border-amber-400/80'
            : 'bg-[#080E18]/68 border border-[#C8AA6E]/55'
      : opacityMode === 'glass'
        ? isBest
          ? 'bg-[#072230]/86 border-2 border-[#0AC8B9] shadow-[0_0_16px_rgba(10,200,185,0.28)]'
          : isTrap
            ? 'bg-[#240B15]/88 border border-rose-500/75'
            : hasSecondaryHighlight
              ? 'bg-[#1A1408]/88 border-2 border-amber-400/75 shadow-[0_0_14px_rgba(251,191,36,0.2)]'
              : 'bg-[#0A111E]/86 border border-[#C8AA6E]/50'
        : isBest
          ? 'bg-[#072230]/96 border-2 border-[#0AC8B9] shadow-[0_0_20px_rgba(10,200,185,0.34)]'
          : isTrap
            ? 'bg-[#240B15]/96 border border-rose-500/75'
            : hasSecondaryHighlight
              ? 'bg-[#1A1408]/96 border-2 border-amber-400/75 shadow-[0_0_16px_rgba(251,191,36,0.24)]'
              : 'bg-[#0A111E]/96 border border-[#C8AA6E]/50'

  const statistics =
    ev.statistics && ev.statistics.games > 0 && Number.isFinite(ev.statistics.deltaFromHero)
      ? ev.statistics
      : null
  const sampleBadge = formatSampleTag(statistics)
  const delta = statistics ? Number((statistics.deltaFromHero * 100).toFixed(1)) : 0
  const deltaLabel = ev.excluded
    ? '—'
    : statistics
      ? `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`
      : '暂无样本'
  const deltaTone =
    ev.excluded || !statistics || delta === 0
      ? 'text-[#94A3B8]'
      : delta > 0
        ? 'text-[#5CF2E5]'
        : 'text-rose-300'

  const comboDeltaPp =
    ev.comboPartnerName &&
    typeof ev.comboDeltaFromPicked === 'number' &&
    Number.isFinite(ev.comboDeltaFromPicked)
      ? Number((ev.comboDeltaFromPicked * 100).toFixed(1))
      : null
  const comboDeltaLabel =
    comboDeltaPp !== null && ev.comboPartnerName
      ? `配【${ev.comboPartnerName}】${comboDeltaPp >= 0 ? '+' : ''}${comboDeltaPp.toFixed(1)}%`
      : null

  if (densityMode === 'minimal') {
    const minimalSubLabel =
      comboDeltaLabel ??
      (ev.rerollAction === 'reroll'
        ? '建议重随'
        : statistics && (ev.lowSampleRelative || statistics.lowSample)
          ? `${sampleBadge.text}·低样本`
          : ev.primaryTag)
    const minimalSubTone = comboDeltaLabel
      ? 'text-amber-300'
      : ev.rerollAction === 'reroll'
        ? 'text-amber-300'
        : isTrap
          ? 'text-rose-300'
          : isBest
            ? 'text-[#5CF2E5]'
            : 'text-[#CBD5E1]'
    return (
      <div
        data-hud-density="minimal"
        className={`w-full rounded-lg px-2.5 py-1.5 shadow-xl space-y-0.5 ${surfaceClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {isBest ? (
              <span className="px-1.5 py-0.5 rounded bg-[#0AC8B9] text-[#070B12] text-[10.5px] font-extrabold flex items-center gap-0.5 shrink-0 [text-shadow:none]">
                <Crown className="w-2.5 h-2.5" />
                {hasDreamAlternative ? '稳健' : '首选'}
              </span>
            ) : isTrap ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[10.5px] font-bold shrink-0">
                避坑
              </span>
            ) : resolvedSecondaryKind === 'dream' ? (
              <span
                data-hud-role="dream-synergy-badge"
                className="px-1.5 py-0.5 rounded bg-amber-400/22 text-amber-200 border border-amber-300/50 text-[10.5px] font-extrabold shrink-0"
              >
                追梦
              </span>
            ) : resolvedSecondaryKind === 'high-wr' ? (
              <span
                data-hud-role="high-wr-alternative-badge"
                className="px-1.5 py-0.5 rounded bg-amber-400/22 text-amber-200 border border-amber-300/50 text-[10.5px] font-extrabold shrink-0"
              >
                高胜
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-white/15 text-[#E2E8F0] text-[10.5px] font-semibold shrink-0">
                {ev.excluded ? '排除' : '备选'}
              </span>
            )}
            <span className="text-[13px] font-bold leading-tight text-[#F8FAFC] truncate">
              {meta.name}
            </span>
          </div>
          <div
            data-hud-role="win-rate-delta"
            aria-label={statistics && !ev.excluded ? `较英雄基础胜率 ${deltaLabel}` : deltaLabel}
            className={`shrink-0 text-right tabular-nums font-extrabold text-[14.5px] leading-tight ${deltaTone}`}
          >
            {deltaLabel}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] leading-tight">
          <span
            data-hud-role={comboDeltaLabel ? 'combo-delta-badge' : undefined}
            className={`truncate font-medium ${minimalSubTone}`}
          >
            {minimalSubLabel}
          </span>
          {statistics && !ev.lowSampleRelative && !statistics.lowSample && (
            <span className="shrink-0 text-[10px] tabular-nums text-[#94A3B8]">
              {sampleBadge.text}
            </span>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={`w-full rounded-xl px-3.5 py-2 shadow-2xl space-y-1 ${surfaceClass}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
          {isBest ? (
            <span className="px-1.5 py-0.5 rounded bg-[#0AC8B9] text-[#070B12] text-[11px] font-extrabold flex items-center gap-0.5 shrink-0 [text-shadow:none]">
              <Crown className="w-3 h-3" />
              {pickHint?.tone === 'positive'
                ? '本局首选'
                : hasDreamAlternative
                  ? '稳健首选'
                  : '首选'}
            </span>
          ) : isTrap ? (
            <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white text-[11px] font-bold shrink-0">
              避坑
            </span>
          ) : resolvedSecondaryKind === 'dream' ? (
            <span
              data-hud-role="dream-synergy-badge"
              className="px-1.5 py-0.5 rounded bg-amber-400/22 text-amber-200 border border-amber-300/50 text-[11px] font-extrabold flex items-center gap-0.5 shrink-0"
            >
              <Sparkles className="w-3 h-3" />
              追梦联动
            </span>
          ) : resolvedSecondaryKind === 'high-wr' ? (
            <span
              data-hud-role="high-wr-alternative-badge"
              className="px-1.5 py-0.5 rounded bg-amber-400/22 text-amber-200 border border-amber-300/50 text-[11px] font-extrabold flex items-center gap-0.5 shrink-0"
            >
              <Sparkles className="w-3 h-3" />
              高胜原卡
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded bg-white/18 text-[#F8FAFC] text-[11px] font-semibold shrink-0">
              {ev.excluded ? '已排除' : ev.referenceOnly ? '小样本参考' : '备选'}
            </span>
          )}
          {ev.rerollAction === 'reroll' && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/22 text-amber-300 border border-amber-400/40 text-[10px] font-bold flex items-center gap-0.5 shrink-0">
              <Dices className="w-2.5 h-2.5" />
              建议重随
            </span>
          )}
          <span className="text-[13.5px] font-bold leading-snug text-[#F8FAFC] break-words">
            {meta.name}
          </span>
        </div>

        <div className="flex flex-col items-end shrink-0">
          <div
            data-hud-role="win-rate-delta"
            aria-label={statistics && !ev.excluded ? `较英雄基础胜率 ${deltaLabel}` : deltaLabel}
            className={`text-right tabular-nums font-extrabold text-[15px] leading-snug ${deltaTone}`}
          >
            {deltaLabel}
          </div>
          {pickHint && (
            <span
              data-hud-role="pick-discrepancy-hint"
              className={`mt-0.5 px-1.5 py-0.2 rounded border text-[9.5px] font-bold leading-tight whitespace-nowrap ${
                pickHint.tone === 'positive'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                  : pickHint.tone === 'negative'
                    ? 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                    : 'bg-amber-500/18 text-amber-200 border-amber-400/35'
              }`}
            >
              {pickHint.label}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-start justify-between gap-1.5 text-xs">
        <span
          className={`font-semibold flex items-start gap-1 min-w-0 leading-snug break-words ${
            ev.comboName
              ? 'text-amber-300'
              : isBest
                ? 'text-[#5CF2E5]'
                : isTrap
                  ? 'text-rose-300'
                  : 'text-[#F3DC9E]'
          }`}
        >
          {ev.comboName && <Sparkles className="w-3 h-3 mt-0.5 shrink-0" />}
          <span className="break-words">{ev.primaryTag}</span>
        </span>

        <div className="flex items-center gap-1 shrink-0 pt-0.5">
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded font-medium tabular-nums ${sampleBadge.tone}`}
          >
            {statistics && ev.lowSampleRelative ? '低样本' : sampleBadge.text}
          </span>
        </div>
      </div>

      {comboDeltaLabel && (
        <div
          data-hud-role="combo-delta-badge"
          title="对比已选强化单卡胜率的组合增量（全阶段两两组合统计）"
          className="flex items-center gap-1 text-[10.5px] font-semibold leading-snug text-amber-300"
        >
          <Sparkles className="w-3 h-3 shrink-0" />
          <span className="truncate">{comboDeltaLabel}</span>
          {ev.comboObservedGames !== undefined && (
            <span className="shrink-0 text-[9.5px] text-amber-200/75 tabular-nums">
              ·{' '}
              {ev.comboObservedGames >= 1000
                ? `${(ev.comboObservedGames / 1000).toFixed(1)}k场`
                : `${ev.comboObservedGames}场`}
            </span>
          )}
        </div>
      )}

      {(ev.funSignal || ev.actionDirective) && (
        <div
          data-hud-role="card-feature"
          className="min-w-0 text-[11px] font-semibold leading-snug break-words"
        >
          {ev.funSignal && (
            <span className="inline-block align-baseline mr-1.5 rounded bg-amber-500/15 px-1 text-amber-300">
              {ev.funSignal.label}
            </span>
          )}
          {ev.actionDirective && (
            <span className={isTrap ? 'text-rose-200' : 'text-[#5CF2E5]'}>
              {ev.actionDirective}
            </span>
          )}
        </div>
      )}
      {densityMode === 'detailed' && (ev.situationReasons[0] || ev.routePreview) && (
        <div
          data-hud-role="card-detail"
          className="text-[11px] leading-snug break-words text-[#E2E8F0]"
        >
          {ev.situationReasons[0]}
          {ev.routePreview && (
            <span className="text-[#5CF2E5]">
              {ev.situationReasons[0] && ' · '}
              {ev.routePreview.title}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
