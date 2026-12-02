import React from 'react'
import { AlertTriangle, Dices, ShieldCheck } from 'lucide-react'
import {
  computeClientBenchSlotLayout,
  type GameAugmentCardBox
} from '@shared/layoutGeometry'
import type {
  AugmentMeta,
  BenchSuggestion,
  GameLiveState,
  HeroMeta,
  HudDensityMode,
  OverlayOpacityMode,
  TacticalAdvice,
  WindowBoundsRect
} from '@shared/types'
import { TIER_STYLE } from '@/components/TierRadar'
import { resolveBenchBadgeSurface } from '../hudConstants'
import { SpatialCardBadge } from './SpatialCardBadge'
import { cardBadgeCssWidth, unrecognizedCardBadgeTop } from '../hudPresentation'

interface HudSpatialBadgesLayerProps {
  isChampSelect: boolean
  enableBenchBadges: boolean
  hasThreePick: boolean
  enableThreePickBadges: boolean
  benchList: BenchSuggestion[]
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
  onRescan: () => void
  enterInteractive: () => void
  leaveInteractive: () => void
}

export const HudSpatialBadgesLayer: React.FC<HudSpatialBadgesLayerProps> = ({
  isChampSelect,
  enableBenchBadges,
  hasThreePick,
  enableThreePickBadges,
  benchList,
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
  onRescan,
  enterInteractive,
  leaveInteractive
}) => {
  const evalByAugId = new Map(
    (advice?.situationalCandidates || []).map((ev) => [ev.augmentId, ev])
  )

  return (
    <>
      {isChampSelect && enableBenchBadges && benchList.length > 0 && (
        <div className="absolute inset-0 pointer-events-none z-30">
          {benchList.map((sug) => {
            const h = heroes[sug.heroId]
            if (!h) return null
            const slot = computeClientBenchSlotLayout(
              viewportW,
              viewportH,
              sug.benchIndex,
              offsetX,
              offsetY
            )
            const isHot = sug.isFavorite || sug.deltaVsCurrent >= 0.02 || sug.tier === 'T0'
            const scaledSlotUi = slot.uiScale * userHudScale
            const tagFontPx = Math.max(9.5, Math.round(11 * scaledSlotUi))
            const wrFontPx = Math.max(10.5, Math.round(12 * scaledSlotUi))

            return (
              <div
                key={`bench-badge-${sug.heroId}-${sug.benchIndex}`}
                style={{
                  left: `${slot.centerX}px`,
                  top: `${slot.badgeTopY}px`,
                  width: `${slot.badgeWidth}px`,
                  padding: `${Math.max(2, Math.round(3.5 * scaledSlotUi))}px ${Math.max(2, Math.round(4 * scaledSlotUi))}px`
                }}
                className={`absolute -translate-x-1/2 rounded border text-center shadow-xl ${resolveBenchBadgeSurface(
                  opacityMode,
                  isHot
                )}`}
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
              </div>
            )
          })}

          <div
            style={{
              left: `${Math.round(clientEffective.x + (192 / 1920) * clientEffective.width)}px`,
              top: `${Math.round(clientEffective.y + (260 / 1080) * clientEffective.height)}px`,
              transform: `scale(${hudUiScale})`,
              transformOrigin: 'top left'
            }}
            className="absolute bg-[#09101D]/92 border border-[#C8AA6E]/45 rounded-lg p-3 space-y-2 shadow-xl w-56"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-[#E2C992]">我方阵容体检</div>
              {advice?.threatRadar && (
                <div className="flex items-center gap-1 text-[10px] tabular-nums">
                  <span className="px-1 py-0.5 rounded bg-orange-500/20 text-orange-300">
                    AD {advice.threatRadar.allyAdCount ?? 0}
                  </span>
                  <span className="px-1 py-0.5 rounded bg-sky-500/20 text-sky-300">
                    AP {advice.threatRadar.allyApCount ?? 0}
                  </span>
                  <span className="px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    坦 {advice.threatRadar.allyTankCount ?? 0}
                  </span>
                </div>
              )}
            </div>
            {densityMode === 'detailed' && <div className="flex items-center gap-1.5 flex-wrap">
              {gameState.allyHeroIds.map((hid, i) => {
                const ah = heroes[hid]
                if (!ah) return null
                return (
                  <div
                    key={`${hid}-${i}`}
                    className="flex items-center gap-1 bg-black/45 px-1.5 py-0.5 rounded"
                  >
                    <img src={ah.avatarUrl} alt="" className="w-5 h-5 rounded" />
                    <span className="text-[10px] text-[#F0E6D2]">{ah.name}</span>
                    <span className={`text-[9px] px-1 rounded border ${TIER_STYLE[ah.tier]}`}>
                      {ah.tier}
                    </span>
                  </div>
                )
              })}
            </div>
            }
            {advice?.recommendedSpells && (
              <div className="text-[10.5px] text-[#5CF2E5] flex items-center gap-1 pt-0.5 border-t border-white/10">
                <span className="text-[#94A3B8]">推荐技能:</span>
                <span className="font-semibold">{advice.recommendedSpells}</span>
              </div>
            )}
            {advice?.threatRadar.allyDamageWarning && (
              <div className="text-[11px] text-amber-300 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{advice.threatRadar.allyDamageWarning}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {hasThreePick && enableThreePickBadges && (
        <div className="absolute inset-0 pointer-events-none z-30">
          {advice?.rerollAdvice && cardBoxes.length > 0 && (
            <div
              title={advice.rerollAdvice.limitation}
              style={{
                left: `${Math.round(viewportW / 2 + (offsetX / 100) * viewportW)}px`,
                top: `${
                  badgeAtBottom
                    ? Math.max(54, cardBoxes[0].cardFrame.y - Math.round(42 * hudUiScale))
                    : cardBoxes[0].rerollRect.y + cardBoxes[0].rerollRect.height + Math.round(12 * hudUiScale)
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
            </div>
          )}

          {gameState.cardSlots.map((slot) => {
            const meta = augments[slot.augmentId]
            const ev = evalByAugId.get(slot.augmentId)
            const box = cardBoxes[slot.slotIndex]
            if (!meta || !ev || !box) return null

            const isBest = ev.isRecommendedPick
            const isTrap = ev.verdict === 'TRAP' || ev.hasConflict
            const anchorY = badgeAtBottom ? box.badgeBottomModeTopY : box.badgeTopModeBottomY
            const finalBadgeScale = box.uiScale * userHudScale
            const badgeCssWidth = cardBadgeCssWidth(cardBoxes, slot.slotIndex, viewportW, userHudScale)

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
                  opacityMode={opacityMode}
                  densityMode={densityMode}
                />
              </div>
            )
          })}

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
                未识别 · 点击重扫
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}
