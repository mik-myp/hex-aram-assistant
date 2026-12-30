import React, { useEffect, useRef, useState } from 'react'
import { isIncompleteOffer } from '@shared/hudProjection'
import { Dices, ShieldCheck } from 'lucide-react'
import { computeClientBenchSlotLayout, type GameAugmentCardBox } from '@shared/layoutGeometry'
import {
  explainAugmentPickDiscrepancy,
  isOfferTrap,
  selectSecondaryHighlight
} from '@shared/hudPickExplanation'
import type {
  AugmentMeta,
  BenchSnipeTargetKind,
  BenchSuggestion,
  ExperimentalClientWritePreferences,
  GameLiveState,
  HeroMeta,
  HudAnchorPosition,
  HudDensityMode,
  OverlayOpacityMode,
  SubsetCardCandidate,
  TacticalAdvice,
  WindowBoundsRect
} from '@shared/types'
import type { AllyTeamGapKind } from '@shared/tacticalTypes'
import { resolveBenchBadgeSurface } from '../hudConstants'
import { SpatialCardBadge } from './SpatialCardBadge'
import { HudChampSelectBriefCard } from './HudChampSelectBriefCard'
import { HudSubsetCardCompare } from './HudSubsetCardCompare'
import { HudChampSelectActionPanel } from './HudChampSelectActionPanel'
import { cardBadgeCssWidth, unrecognizedCardBadgeTop } from '../hudPresentation'
import type { HudDragHandleProps, HudDragOffset } from '../useHudDraggable'

interface HudSpatialBadgesLayerProps {
  isChampSelect: boolean
  enableBenchBadges: boolean
  hasThreePick: boolean
  enableThreePickBadges: boolean
  benchList: BenchSuggestion[]
  subsetCards?: SubsetCardCandidate[]
  heroes: Record<string, HeroMeta>
  augments: Record<string, AugmentMeta>
  gameState: GameLiveState
  advice: TacticalAdvice | null
  viewportW: number
  viewportH: number
  offsetX: number
  offsetY: number
  userHudScale: number
  hudUiScale: number
  badgeAtBottom: boolean
  opacityMode: OverlayOpacityMode
  densityMode: HudDensityMode
  clientEffective: WindowBoundsRect
  cardBoxes: GameAugmentCardBox[]
  useMeasuredCardCenters?: boolean
  champBriefPos?: HudAnchorPosition | null
  champBriefDragOffset?: HudDragOffset
  champBriefDragHandleProps?: HudDragHandleProps
  champBriefDragging?: boolean
  champSubsetPos?: HudAnchorPosition | null
  champSubsetDragOffset?: HudDragOffset
  champSubsetDragHandleProps?: HudDragHandleProps
  champSubsetDragging?: boolean
  experimentalPrefs?: ExperimentalClientWritePreferences
  simulatorActionPanelPreview?: boolean
  champActionPanelPos?: HudAnchorPosition | null
  champActionPanelDragOffset?: HudDragOffset
  champActionPanelDragHandleProps?: HudDragHandleProps
  champActionPanelDragging?: boolean
  expBusyHeroId?: string | null
  expPrepBusy?: 'spells' | 'items' | null
  expFeedback?: string | null
  onManualBenchSwap?: (heroId: string) => void
  onStartBenchSnipe?: (heroId: string, kind: BenchSnipeTargetKind) => void
  onCancelBenchSnipe?: () => void
  onApplyRecommendedSpells?: () => void
  onSyncHeroItemSets?: () => void
  onRescan: () => void
  enterInteractive: () => void
  leaveInteractive: () => void
}

const TEAM_GAP_LABELS: Record<AllyTeamGapKind, string> = {
  frontline: '前排',
  engage: '开团',
  ad: '物理输出',
  ap: '法术输出',
  'waveclear-range': '手长清线'
}

export const HudSpatialBadgesLayer: React.FC<HudSpatialBadgesLayerProps> = ({
  isChampSelect,
  enableBenchBadges,
  hasThreePick,
  enableThreePickBadges,
  benchList,
  subsetCards = [],
  heroes,
  augments,
  gameState,
  advice,
  viewportW,
  viewportH,
  offsetX,
  offsetY,
  userHudScale,
  hudUiScale,
  badgeAtBottom,
  opacityMode,
  densityMode,
  clientEffective,
  cardBoxes,
  useMeasuredCardCenters = true,
  champBriefPos,
  champBriefDragOffset,
  champBriefDragHandleProps,
  champBriefDragging,
  champSubsetPos,
  champSubsetDragOffset,
  champSubsetDragHandleProps,
  champSubsetDragging,
  experimentalPrefs,
  simulatorActionPanelPreview = false,
  champActionPanelPos,
  champActionPanelDragOffset,
  champActionPanelDragHandleProps,
  champActionPanelDragging,
  expBusyHeroId,
  expPrepBusy,
  expFeedback,
  onManualBenchSwap,
  onStartBenchSnipe,
  onCancelBenchSnipe,
  onApplyRecommendedSpells,
  onSyncHeroItemSets,
  onRescan,
  enterInteractive,
  leaveInteractive
}) => {
  const evalByAugId = new Map((advice?.situationalCandidates || []).map((ev) => [ev.augmentId, ev]))
  const visibleEvals = gameState.cardSlots.flatMap((slot) => {
    const row = evalByAugId.get(slot.augmentId)
    return row && augments[slot.augmentId] && cardBoxes[slot.slotIndex] ? [row] : []
  })
  const partialOffer =
    isIncompleteOffer(gameState) || visibleEvals.length !== gameState.candidateAugmentIds.length
  const champSelectSessionKey =
    `${isChampSelect ? 'champ-select' : 'other'}:${gameState.connectionMode}:` +
    (gameState.modeSupport?.gameId ?? gameState.simulatorScene ?? '')
  const [hoveredBenchSlot, setHoveredBenchSlot] = useState<{
    heroId: string
    benchIndex: number
    sessionKey: string
  } | null>(null)
  const [briefCollapseState, setBriefCollapseState] = useState({
    sessionKey: champSelectSessionKey,
    collapsed: false
  })
  const [subsetCollapseState, setSubsetCollapseState] = useState({
    sessionKey: champSelectSessionKey,
    collapsed: false
  })
  const [actionPanelCollapseState, setActionPanelCollapseState] = useState({
    sessionKey: champSelectSessionKey,
    collapsed: false
  })
  const briefCollapsed =
    briefCollapseState.sessionKey === champSelectSessionKey && briefCollapseState.collapsed
  const subsetCollapsed =
    subsetCollapseState.sessionKey === champSelectSessionKey && subsetCollapseState.collapsed
  const actionPanelCollapsed =
    actionPanelCollapseState.sessionKey === champSelectSessionKey &&
    actionPanelCollapseState.collapsed
  const interaction = useRef({ active: false, leave: leaveInteractive })
  interaction.current.leave = leaveInteractive
  const enterChampSelectInteractive = (): void => {
    interaction.current.active = true
    enterInteractive()
  }
  const leaveChampSelectInteractive = (): void => {
    interaction.current.active = false
    leaveInteractive()
  }
  useEffect(() => {
    setHoveredBenchSlot(null)
    setBriefCollapseState({ sessionKey: champSelectSessionKey, collapsed: false })
    setSubsetCollapseState({ sessionKey: champSelectSessionKey, collapsed: false })
    setActionPanelCollapseState({ sessionKey: champSelectSessionKey, collapsed: false })
    return () => {
      if (interaction.current.active) {
        interaction.current.active = false
        interaction.current.leave()
      }
    }
  }, [isChampSelect, champSelectSessionKey])
  useEffect(() => {
    if (
      hoveredBenchSlot &&
      (hoveredBenchSlot.sessionKey !== champSelectSessionKey ||
        !enableBenchBadges ||
        !isChampSelect ||
        !benchList.some(
          (row) =>
            row.heroId === hoveredBenchSlot.heroId &&
            row.benchIndex === hoveredBenchSlot.benchIndex &&
            heroes[row.heroId]
        ))
    ) {
      setHoveredBenchSlot(null)
      interaction.current.active = false
      leaveInteractive()
    }
  }, [
    hoveredBenchSlot,
    champSelectSessionKey,
    enableBenchBadges,
    isChampSelect,
    benchList,
    heroes,
    leaveInteractive
  ])

  const badgeBoxes = useMeasuredCardCenters
    ? cardBoxes.map((box) => {
        const slot = gameState.cardSlots.find((slot) => slot.slotIndex === box.slotIndex)
        return slot && Number.isFinite(slot.xRatio) && slot.xRatio > 0 && slot.xRatio < 1
          ? { ...box, centerX: Math.round(slot.xRatio * viewportW + (offsetX / 100) * viewportW) }
          : box
      })
    : cardBoxes

  return (
    <>
      {isChampSelect && enableBenchBadges && benchList.length > 0 && (
        <div
          data-hud-bench-layer="1"
          className={`absolute inset-0 pointer-events-none ${
            hoveredBenchSlot?.sessionKey === champSelectSessionKey ? 'z-50' : 'z-30'
          }`}
        >
          {benchList.map((sug) => {
            const h = heroes[sug.heroId]
            if (!h) return null
            const slot = computeClientBenchSlotLayout(
              viewportW,
              viewportH,
              sug.benchIndex,
              offsetX,
              offsetY,
              gameState.clientZoomScale
            )
            const isHot =
              sug.isFavorite ||
              Boolean(sug.matchedGap) ||
              sug.deltaVsCurrent >= 0.02 ||
              sug.tier === 'T0'
            const scaledSlotUi = slot.uiScale * userHudScale
            const tagFontPx = Math.max(9.5, Math.round(11 * scaledSlotUi))
            const wrFontPx = Math.max(10.5, Math.round(12 * scaledSlotUi))
            const badgeTopY = Math.max(
              Math.round(slot.badgeTopY),
              slot.portrait.y + slot.portrait.height + 5
            )
            const isHovered =
              hoveredBenchSlot?.sessionKey === champSelectSessionKey &&
              hoveredBenchSlot.heroId === sug.heroId &&
              hoveredBenchSlot.benchIndex === sug.benchIndex
            const previewWidth = Math.min(252, Math.max(0, viewportW - 16))
            const previewLeft = Math.max(
              8,
              Math.min(slot.centerX - previewWidth / 2, viewportW - previewWidth - 8)
            )

            return (
              <div
                key={`bench-badge-${sug.heroId}-${sug.benchIndex}`}
                data-hud-bench-badge="1"
                data-hud-interactive="1"
                style={{
                  left: `${slot.centerX}px`,
                  top: `${badgeTopY}px`,
                  width: `${slot.badgeWidth}px`,
                  padding: `${Math.max(2, Math.round(3.5 * scaledSlotUi))}px ${Math.max(2, Math.round(4 * scaledSlotUi))}px`
                }}
                className={`absolute -translate-x-1/2 rounded border text-center shadow-xl ${
                  isHovered ? 'z-50' : 'z-10'
                } ${resolveBenchBadgeSurface(
                  opacityMode,
                  isHot
                )} pointer-events-auto cursor-default`}
                onMouseEnter={() => {
                  setHoveredBenchSlot({
                    heroId: sug.heroId,
                    benchIndex: sug.benchIndex,
                    sessionKey: champSelectSessionKey
                  })
                  enterChampSelectInteractive()
                }}
                onMouseLeave={() => {
                  setHoveredBenchSlot((current) =>
                    current?.heroId === sug.heroId && current.benchIndex === sug.benchIndex
                      ? null
                      : current
                  )
                  leaveChampSelectInteractive()
                }}
              >
                <div
                  style={{ fontSize: `${tagFontPx}px` }}
                  className={`font-bold truncate leading-tight ${
                    isHot ? 'text-[#5CF2E5]' : 'text-[#E2C992]'
                  }`}
                >
                  {sug.shortTag}
                </div>
                <div
                  style={{ fontSize: `${wrFontPx}px` }}
                  className="font-extrabold text-[#F0E6D2] leading-tight mt-0.5 tabular-nums"
                >
                  {(sug.winRate * 100).toFixed(1)}%
                </div>
                {densityMode === 'detailed' && (
                  <div
                    style={{ fontSize: `${Math.max(8, tagFontPx - 1)}px` }}
                    className={`font-semibold leading-tight tabular-nums ${
                      sug.deltaVsCurrent >= 0 ? 'text-[#0AC8B9]' : 'text-rose-400'
                    }`}
                  >
                    {sug.deltaVsCurrent >= 0 ? '+' : ''}
                    {(sug.deltaVsCurrent * 100).toFixed(1)}pp
                  </div>
                )}
                {isHovered && (
                  <div
                    data-hud-bench-preview="1"
                    style={{
                      left: `${previewLeft - slot.centerX + slot.badgeWidth / 2}px`,
                      top: 'calc(100% + 4px)',
                      width: `${previewWidth}px`
                    }}
                    className="pointer-events-none absolute z-50 rounded-md border border-[#C8AA6E]/55 bg-[#09101D]/98 p-2 text-left text-[#F0E6D2] shadow-xl"
                  >
                    <div className="flex items-center gap-1.5 text-[12px] font-bold">
                      <span className="truncate">{h.name}</span>
                      <span className="shrink-0 rounded bg-amber-500/15 px-1 text-amber-200">
                        {sug.tier}
                      </span>
                      {sug.primaryStyleLabel && (
                        <span className="ml-auto shrink-0 text-[#5CF2E5]">
                          {sug.primaryStyleLabel}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] tabular-nums text-slate-200">
                      胜率 {(sug.winRate * 100).toFixed(1)}% · 当前英雄差{' '}
                      {sug.deltaVsCurrent >= 0 ? '+' : ''}
                      {(sug.deltaVsCurrent * 100).toFixed(1)}pp
                    </div>
                    <div className="mt-1 text-[11px] leading-snug text-slate-300">{sug.reason}</div>
                    {sug.matchedGap && (
                      <div className="mt-0.5 text-[11px] text-amber-200">
                        阵容补位：{TEAM_GAP_LABELS[sug.matchedGap]}
                      </div>
                    )}
                    {sug.swapImpact &&
                      (sug.swapImpact.gains.length > 0 || sug.swapImpact.losses.length > 0) && (
                        <div
                          data-hud-bench-swap-impact="1"
                          className="mt-1.5 space-y-0.5 border-t border-white/10 pt-1.5 text-[11px] leading-snug"
                        >
                          {sug.swapImpact.gains.length > 0 && (
                            <div className="text-emerald-300">
                              <span className="font-semibold">换入增益：</span>
                              {sug.swapImpact.gains.join(' · ')}
                            </div>
                          )}
                          <div
                            className={
                              sug.swapImpact.losses.length > 0 ? 'text-rose-300' : 'text-slate-400'
                            }
                          >
                            <span className="font-semibold">换出损失：</span>
                            {sug.swapImpact.losses.length > 0
                              ? sug.swapImpact.losses.join(' · ')
                              : '无明显阵容损失'}
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {isChampSelect && enableBenchBadges && !gameState.myHeroId && subsetCards.length > 0 && (
        <HudSubsetCardCompare
          candidates={subsetCards}
          heroes={heroes}
          clientEffective={clientEffective}
          hudUiScale={hudUiScale}
          offsetX={offsetX}
          offsetY={offsetY}
          collapsed={subsetCollapsed}
          onToggleCollapsed={() =>
            setSubsetCollapseState((current) => ({
              sessionKey: champSelectSessionKey,
              collapsed: current.sessionKey === champSelectSessionKey ? !current.collapsed : true
            }))
          }
          customPosition={champSubsetPos}
          dragOffset={champSubsetDragOffset}
          dragHandleProps={champSubsetDragHandleProps}
          dragging={champSubsetDragging}
          enterInteractive={enterChampSelectInteractive}
          leaveInteractive={leaveChampSelectInteractive}
        />
      )}

      {isChampSelect && Boolean(gameState.myHeroId) && (
        <HudChampSelectBriefCard
          brief={advice?.champSelectBrief}
          hero={gameState.myHeroId ? heroes[gameState.myHeroId] : undefined}
          benchList={benchList}
          heroes={heroes}
          clientEffective={clientEffective}
          hudUiScale={hudUiScale}
          collapsed={briefCollapsed}
          onToggleCollapsed={() =>
            setBriefCollapseState((current) => ({
              sessionKey: champSelectSessionKey,
              collapsed: current.sessionKey === champSelectSessionKey ? !current.collapsed : true
            }))
          }
          customPosition={champBriefPos}
          dragOffset={champBriefDragOffset}
          dragHandleProps={champBriefDragHandleProps}
          dragging={champBriefDragging}
          enterInteractive={enterChampSelectInteractive}
          leaveInteractive={leaveChampSelectInteractive}
        />
      )}

      {isChampSelect && (
        <HudChampSelectActionPanel
          experimentalPrefs={experimentalPrefs}
          simulatorPreview={simulatorActionPanelPreview}
          myHeroId={gameState.myHeroId}
          benchHeroIds={gameState.benchHeroIds}
          waitingBenchHeroIds={gameState.waitingBenchHeroIds ?? []}
          teammateHeroIds={gameState.teammateHeroIds ?? []}
          mySpellIds={gameState.mySpellIds}
          recommendedSpellsLabel={advice?.champSelectBrief?.recommendedSpells}
          heroes={heroes}
          flowState={gameState.experimentalFlow}
          clientEffective={clientEffective}
          hudUiScale={hudUiScale}
          collapsed={actionPanelCollapsed}
          onToggleCollapsed={() =>
            setActionPanelCollapseState((current) => ({
              sessionKey: champSelectSessionKey,
              collapsed: current.sessionKey === champSelectSessionKey ? !current.collapsed : true
            }))
          }
          customPosition={champActionPanelPos}
          dragOffset={champActionPanelDragOffset}
          dragHandleProps={champActionPanelDragHandleProps}
          dragging={champActionPanelDragging}
          busyHeroId={expBusyHeroId}
          prepBusy={expPrepBusy}
          feedbackText={expFeedback}
          onManualSwap={onManualBenchSwap ?? (() => {})}
          onStartSnipe={onStartBenchSnipe ?? (() => {})}
          onCancelSnipe={onCancelBenchSnipe ?? (() => {})}
          onApplySpells={onApplyRecommendedSpells ?? (() => {})}
          onSyncItemSets={onSyncHeroItemSets ?? (() => {})}
          enterInteractive={enterChampSelectInteractive}
          leaveInteractive={leaveChampSelectInteractive}
        />
      )}

      {hasThreePick && enableThreePickBadges && (
        <div className="absolute inset-0 pointer-events-none z-30">
          {!partialOffer && advice?.rerollAdvice && cardBoxes.length > 0 && (
            <div
              title={advice.rerollAdvice.limitation}
              style={{
                left: `${Math.round(viewportW / 2 + (offsetX / 100) * viewportW)}px`,
                top: `${
                  badgeAtBottom
                    ? Math.max(54, cardBoxes[0].cardFrame.y - Math.round(42 * hudUiScale))
                    : cardBoxes[0].rerollRect.y +
                      cardBoxes[0].rerollRect.height +
                      Math.round(12 * hudUiScale)
                }px`,
                maxWidth: `${Math.max(240, (viewportW - 32) / Math.max(0.5, hudUiScale))}px`,
                transform: `translateX(-50%) scale(${hudUiScale})`,
                transformOrigin: 'top center'
              }}
              className={`absolute px-3 py-1 rounded-lg border shadow-xl flex items-center gap-1.5 text-[11.5px] font-semibold whitespace-normal text-center ${
                advice.rerollAdvice.shouldReroll
                  ? 'bg-[#28120B]/94 border-amber-400/75 text-amber-200'
                  : 'bg-[#081924]/92 border-[#0AC8B9]/55 text-[#E2F7F5]'
              }`}
            >
              {advice.rerollAdvice.shouldReroll ? (
                <Dices className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-[#3CE6D8] shrink-0" />
              )}
              <span className="text-[10px] opacity-70 shrink-0">规则参考</span>
              <span>{advice.rerollAdvice.summary}</span>
              {advice.rerollAdvice.poolRankSummary && (
                <span className="text-[10.5px] opacity-85 border-l border-current/25 pl-1.5 tabular-nums">
                  {advice.rerollAdvice.poolRankSummary}
                </span>
              )}
            </div>
          )}

          {(() => {
            const visibleForHints = partialOffer ? [] : visibleEvals
            const discrepancyHints = explainAugmentPickDiscrepancy(visibleForHints)
            const secondaryHighlight = selectSecondaryHighlight(visibleForHints)
            return gameState.cardSlots.map((slot) => {
              const meta = augments[slot.augmentId]
              const ev = evalByAugId.get(slot.augmentId)
              const box = badgeBoxes[slot.slotIndex]
              if (!meta || !ev || !box) return null

              const isBest = !partialOffer && ev.isRecommendedPick
              const isTrap = isOfferTrap(ev)
              const anchorY = badgeAtBottom ? box.badgeBottomModeTopY : box.badgeTopModeBottomY
              const finalBadgeScale = box.uiScale * userHudScale
              const badgeCssWidth = cardBadgeCssWidth(
                badgeBoxes,
                slot.slotIndex,
                viewportW,
                userHudScale
              )
              const secondaryKind =
                secondaryHighlight?.augmentId === slot.augmentId ? secondaryHighlight.kind : null

              return (
                <div
                  key={`aug-badge-${slot.slotIndex}-${slot.augmentId}`}
                  data-hud-card-slot={slot.slotIndex}
                  data-hud-capture-mask="1"
                  style={{
                    left: `${box.centerX}px`,
                    top: `${anchorY}px`,
                    width: `${badgeCssWidth}px`,
                    transform: badgeAtBottom
                      ? `translate(-50%, 0) scale(${finalBadgeScale})`
                      : `translate(-50%, -100%) scale(${finalBadgeScale})`,
                    transformOrigin: badgeAtBottom ? 'top center' : 'bottom center'
                  }}
                  className="absolute"
                >
                  <SpatialCardBadge
                    meta={meta}
                    ev={ev}
                    isBest={isBest}
                    isTrap={isTrap}
                    isDreamAlternative={secondaryKind === 'dream'}
                    secondaryHighlightKind={secondaryKind}
                    hasDreamAlternative={secondaryHighlight?.kind === 'dream'}
                    pickHint={discrepancyHints.get(slot.augmentId) ?? null}
                    opacityMode={opacityMode}
                    densityMode={densityMode}
                  />
                </div>
              )
            })
          })()}

          {(gameState.unrecognizedCardSlots || []).map((slotIndex) => {
            const box = cardBoxes[slotIndex]
            if (!box) return null
            return (
              <button
                key={`unrecognized-slot-${slotIndex}`}
                type="button"
                data-hud-interactive="1"
                data-hud-capture-mask="1"
                aria-label={`第 ${slotIndex + 1} 张海克斯未识别，点击重扫`}
                title="未识别此卡；点击重新识别当前卡片"
                onClick={onRescan}
                onMouseEnter={enterInteractive}
                onMouseLeave={leaveInteractive}
                style={{
                  left: `${box.centerX}px`,
                  top: unrecognizedCardBadgeTop(box, badgeAtBottom),
                  transform: badgeAtBottom ? 'translate(-50%, 0)' : 'translate(-50%, -100%)'
                }}
                className="pointer-events-auto absolute z-40 rounded-md border border-amber-300/70 bg-[#17130D]/95 px-2 py-1 text-[10px] font-semibold text-amber-100 shadow-lg cursor-pointer hover:border-amber-200"
              >
                已识别 {gameState.cardSlots.length}/{gameState.offerTotalSlots ?? cardBoxes.length}{' '}
                · 未识别 · 点击重扫
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}
