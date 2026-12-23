import React from 'react'
import { ChevronDown, ChevronUp, GripVertical, Sparkles } from 'lucide-react'
import { computeClientSubsetCardLayouts } from '@shared/layoutGeometry'
import type {
  HeroMeta,
  HudAnchorPosition,
  SubsetCardCandidate,
  WindowBoundsRect
} from '@shared/types'
import type { AllyTeamGapKind } from '@shared/tacticalTypes'
import type { HudDragHandleProps, HudDragOffset } from '../useHudDraggable'

interface HudSubsetCardCompareProps {
  candidates: SubsetCardCandidate[]
  heroes: Record<string, HeroMeta>
  clientEffective: WindowBoundsRect
  hudUiScale: number
  offsetX?: number
  offsetY?: number
  collapsed?: boolean
  onToggleCollapsed?: () => void
  customPosition?: HudAnchorPosition | null
  dragOffset?: HudDragOffset
  dragHandleProps?: HudDragHandleProps
  dragging?: boolean
  enterInteractive?: () => void
  leaveInteractive?: () => void
}

const RARITY_COLOR: Record<'prismatic' | 'gold' | 'silver', string> = {
  prismatic: 'text-fuchsia-200',
  gold: 'text-amber-200',
  silver: 'text-sky-200'
}

const TEAM_GAP_LABELS: Record<AllyTeamGapKind, string> = {
  frontline: '补前排',
  engage: '补开团',
  ad: '补物理输出',
  ap: '补法术输出',
  'waveclear-range': '补手长清线'
}

export function computeSubsetCardCompareCoords(
  clientEffective: WindowBoundsRect,
  hudUiScale: number,
  count: number,
  customPosition?: HudAnchorPosition | null,
  dragOffset?: HudDragOffset,
  offsetX = 0,
  offsetY = 0
): {
  centerX: number
  anchorBottomY: number
  shiftX: number
  shiftY: number
  scale: number
  cards: ReturnType<typeof computeClientSubsetCardLayouts>
} {
  const cards = computeClientSubsetCardLayouts(clientEffective, count, offsetX, offsetY)
  const scale = Math.max(0.68, Math.min(1.15, Number((hudUiScale * 1.15).toFixed(3))))
  const defaultCenterX = clientEffective.x + clientEffective.width / 2
  const defaultBottomY =
    cards[0]?.badgeBottomY ?? Math.round(clientEffective.y + clientEffective.height * 0.34)

  const targetCenterX = customPosition
    ? clientEffective.x + customPosition.x * clientEffective.width
    : defaultCenterX
  const targetBottomY = customPosition
    ? clientEffective.y + customPosition.y * clientEffective.height
    : defaultBottomY

  const minCenterX = clientEffective.x + clientEffective.width * 0.2
  const maxCenterX = clientEffective.x + clientEffective.width * 0.8
  const minBottomY = clientEffective.y + 80
  const maxBottomY = clientEffective.y + clientEffective.height - 60

  const centerX = Math.round(
    Math.max(minCenterX, Math.min(maxCenterX, targetCenterX + (dragOffset?.dx ?? 0)))
  )
  const anchorBottomY = Math.round(
    Math.max(minBottomY, Math.min(maxBottomY, targetBottomY + (dragOffset?.dy ?? 0)))
  )
  return {
    centerX,
    anchorBottomY,
    shiftX: centerX - defaultCenterX,
    shiftY: anchorBottomY - defaultBottomY,
    scale,
    cards
  }
}

export const HudSubsetCardCompare: React.FC<HudSubsetCardCompareProps> = ({
  candidates,
  heroes,
  clientEffective,
  hudUiScale,
  offsetX = 0,
  offsetY = 0,
  collapsed = false,
  onToggleCollapsed,
  customPosition,
  dragOffset,
  dragHandleProps,
  dragging = false,
  enterInteractive,
  leaveInteractive
}) => {
  if (candidates.length === 0) return null

  const count = candidates.length
  const { centerX, anchorBottomY, shiftX, shiftY, scale, cards } = computeSubsetCardCompareCoords(
    clientEffective,
    hudUiScale,
    count,
    customPosition,
    dragOffset,
    offsetX,
    offsetY
  )

  const headerTopY = collapsed
    ? Math.max(clientEffective.y + 8, anchorBottomY - 36)
    : Math.max(
        clientEffective.y + 6,
        Math.round(clientEffective.y + clientEffective.height * 0.012)
      )

  return (
    <div
      data-hud-role="subset-card-compare"
      aria-label="开局候选英雄卡片对比"
      className="pointer-events-none absolute inset-0 z-30 text-[#F0E6D2]"
    >
      {/* Compact floating control pill at top center (drag handle moves all per-card badges together) */}
      <div
        style={{
          left: `${centerX}px`,
          top: `${headerTopY}px`,
          transform: `translateX(-50%) scale(${scale})`,
          transformOrigin: 'top center'
        }}
        className="pointer-events-none absolute inline-flex max-w-[92%] items-center gap-2 rounded-full border border-[#C8AA6E]/65 bg-[#09101D]/96 px-3.5 py-1.5 shadow-xl"
      >
        {dragHandleProps && (
          <button
            type="button"
            data-hud-interactive="1"
            data-hud-drag-handle="subset-card-compare"
            aria-label="拖动开局选卡对比位置（双击回正）"
            title="拖动调整全部开局卡片位置（双击回正）"
            onMouseEnter={enterInteractive}
            onMouseLeave={leaveInteractive}
            className={`pointer-events-auto -ml-1 inline-flex h-6 w-5 shrink-0 items-center justify-center rounded text-[#94A3B8] hover:bg-white/10 hover:text-[#E2C992] touch-none ${
              dragging ? 'cursor-grabbing text-[#E2C992]' : 'cursor-grab'
            }`}
            {...dragHandleProps}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}
        <Sparkles className="h-4 w-4 shrink-0 text-[#5CF2E5]" />
        <strong className="shrink-0 text-[13.5px] font-bold text-[#F0E6D2]">
          开局选卡对比 · {count} 选 1
        </strong>
        {!collapsed && (
          <span className="truncate text-[12px] text-[#94A3B8]">
            各卡已对齐客户端卡片正上方 · 拖动左侧手柄可微调
          </span>
        )}
        {onToggleCollapsed && (
          <button
            type="button"
            data-hud-interactive="1"
            aria-label={collapsed ? '展开开局选卡对比' : '收起开局选卡对比'}
            aria-expanded={!collapsed}
            title={collapsed ? '展开开局选卡对比' : '收起开局选卡对比'}
            onClick={onToggleCollapsed}
            onMouseEnter={enterInteractive}
            onMouseLeave={leaveInteractive}
            className="pointer-events-auto ml-1 inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#C8AA6E] hover:bg-white/10 focus-visible:outline focus-visible:outline-[#C8AA6E]"
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Each comparison card sits independently & directly above its matching client champion card */}
      {!collapsed &&
        candidates.map((card, idx) => {
          const slot = cards[idx]
          if (!slot) return null
          const meta = heroes[card.heroId]
          const hasStats = (meta?.games ?? 0) > 0
          const cardCenterX = Math.round(slot.centerX + shiftX)
          const cardBottomY = Math.round(slot.badgeBottomY + shiftY)
          const cssWidth = Math.max(196, Math.round(slot.badgeWidth / scale))

          return (
            <div
              key={`subset-card-${card.heroId}`}
              data-hud-subset-card={card.heroId}
              style={{
                left: `${cardCenterX}px`,
                top: `${cardBottomY}px`,
                width: `${cssWidth}px`,
                transform: `translate(-50%, -100%) scale(${scale})`,
                transformOrigin: 'bottom center'
              }}
              className={`pointer-events-none absolute flex flex-col rounded-xl border-2 p-3 shadow-2xl ${
                card.recommended
                  ? 'border-[#0AC8B9]/85 bg-[#0A1E2B]/96 shadow-[0_8px_28px_rgba(10,200,185,0.24)]'
                  : 'border-[#C8AA6E]/55 bg-[#09111F]/96'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {meta?.avatarUrl ? (
                  <img
                    src={meta.avatarUrl}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded-md border border-[#C8AA6E]/55 object-cover"
                  />
                ) : (
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#C8AA6E]/55 bg-[#162235] text-[13px] font-bold text-[#E2C992]">
                    {card.heroName.slice(0, 1)}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <strong className="truncate text-[15.5px] font-bold leading-tight text-[#F0E6D2]">
                      {card.heroName}
                    </strong>
                    <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-bold text-amber-200">
                      {card.tier}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[13.5px] tabular-nums">
                    <span className="font-extrabold text-[#F0E6D2]">
                      {hasStats ? `${(card.winRate * 100).toFixed(1)}%` : '暂无样本'}
                    </span>
                    <span
                      className={`truncate text-[12px] font-semibold ${
                        card.recommended || card.isFavorite || card.isMayhemBonusHero
                          ? 'text-[#5CF2E5]'
                          : 'text-[#E2C992]'
                      }`}
                    >
                      {card.shortTag}
                    </span>
                  </div>
                </div>
                {card.recommended && (
                  <span className="shrink-0 self-start rounded-md border border-[#0AC8B9]/55 bg-[#0AC8B9]/25 px-1.5 py-0.5 text-[11px] font-bold text-[#5CF2E5]">
                    推荐
                  </span>
                )}
              </div>

              <div className="mt-2 space-y-1 border-t border-white/12 pt-1.5 text-[12.5px] leading-snug">
                <div className="break-words font-medium text-[#5CF2E5]">
                  {card.primaryStyleLabel}
                  {card.secondaryStyleLabel ? ` / ${card.secondaryStyleLabel}` : ''}
                </div>
                {card.recommendedSpells && (
                  <div className="break-words text-[#CBD5E1]">
                    <span className="text-[#94A3B8]">技能：</span>
                    {card.recommendedSpells}
                  </div>
                )}
                {card.matchedGap && (
                  <div className="font-medium text-amber-200">
                    阵容契合：{TEAM_GAP_LABELS[card.matchedGap]}
                  </div>
                )}
                {card.modeModifierNotice && (
                  <div className="break-words text-emerald-200">{card.modeModifierNotice}</div>
                )}
              </div>

              <div className="mt-2 border-t border-white/12 pt-1.5 text-[12px]">
                <div className="mb-1 font-medium text-[#94A3B8]">核心追梦海克斯</div>
                {card.topAugments.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {card.topAugments.map((aug) => (
                      <span
                        key={aug.augmentId}
                        className="inline-flex max-w-full items-center gap-1 rounded-md bg-white/10 px-1.5 py-0.5 leading-snug"
                      >
                        <span className={`truncate font-medium ${RARITY_COLOR[aug.rarity]}`}>
                          {aug.name}
                        </span>
                        <b className="shrink-0 tabular-nums text-[#5CF2E5]">
                          +{(aug.deltaWinRate * 100).toFixed(1)}%
                        </b>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="text-[#64748B]">暂无达标样本</div>
                )}
              </div>
            </div>
          )
        })}
    </div>
  )
}
