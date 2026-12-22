import React from 'react'
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react'
import type {
  ChampSelectBrief,
  BenchSuggestion,
  HeroMeta,
  HudAnchorPosition,
  WindowBoundsRect
} from '@shared/types'
import type { HudDragHandleProps, HudDragOffset } from '../useHudDraggable'

interface HudChampSelectBriefCardProps {
  brief?: ChampSelectBrief
  hero?: HeroMeta
  benchList: BenchSuggestion[]
  heroes: Record<string, HeroMeta>
  clientEffective: WindowBoundsRect
  hudUiScale: number
  collapsed?: boolean
  onToggleCollapsed?: () => void
  customPosition?: HudAnchorPosition | null
  dragOffset?: HudDragOffset
  dragHandleProps?: HudDragHandleProps
  dragging?: boolean
  enterInteractive?: () => void
  leaveInteractive?: () => void
}

const RARITY: Record<'prismatic' | 'gold' | 'silver', { label: string; color: string }> = {
  prismatic: { label: '棱彩', color: 'text-fuchsia-200' },
  gold: { label: '黄金', color: 'text-amber-200' },
  silver: { label: '白银', color: 'text-sky-200' }
}

export function computeChampSelectBriefCoords(
  clientEffective: WindowBoundsRect,
  hudUiScale: number,
  customPosition?: HudAnchorPosition | null,
  dragOffset?: HudDragOffset
): { left: number; top: number; briefWidth: number; briefScale: number } {
  const briefScale = Math.max(0.88, Math.min(1.25, hudUiScale))
  const horizontalInset = Math.min(8, clientEffective.width / 2)
  const briefWidth = Math.max(
    0,
    Math.min(296, clientEffective.width / briefScale - horizontalInset * 2)
  )
  const minLeft = clientEffective.x + horizontalInset
  const maxLeft = Math.max(
    minLeft,
    clientEffective.x + clientEffective.width - briefWidth * briefScale - horizontalInset
  )
  const minTop = clientEffective.y + 8
  const maxTop = Math.max(minTop, clientEffective.y + clientEffective.height - 64)
  const baseLeft = customPosition
    ? clientEffective.x + customPosition.x * clientEffective.width
    : clientEffective.x + (192 / 1920) * clientEffective.width
  const baseTop = customPosition
    ? clientEffective.y + customPosition.y * clientEffective.height
    : clientEffective.y + (260 / 1080) * clientEffective.height
  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, baseLeft + (dragOffset?.dx ?? 0))))
  const top = Math.round(Math.max(minTop, Math.min(maxTop, baseTop + (dragOffset?.dy ?? 0))))
  return { left, top, briefWidth, briefScale }
}

export const HudChampSelectBriefCard: React.FC<HudChampSelectBriefCardProps> = ({
  brief,
  hero,
  benchList,
  heroes,
  clientEffective,
  hudUiScale,
  collapsed = false,
  onToggleCollapsed,
  customPosition,
  dragOffset,
  dragHandleProps,
  dragging = false,
  enterInteractive,
  leaveInteractive
}) => {
  const bestSwap =
    hero &&
    benchList
      .filter((row) => row.score > hero.smoothedWinRate + 0.015)
      .sort((a, b) => b.score - a.score)[0]
  const swapHero = bestSwap ? heroes[bestSwap.heroId] : undefined
  const { left, top, briefWidth, briefScale } = computeChampSelectBriefCoords(
    clientEffective,
    hudUiScale,
    customPosition,
    dragOffset
  )
  return (
    <div
      data-hud-role="champ-select-brief"
      aria-label="选人速览卡"
      style={{
        left,
        top,
        width: briefWidth,
        transform: `scale(${briefScale})`,
        transformOrigin: 'top left'
      }}
      className={`absolute z-30 pointer-events-none w-[296px] overflow-hidden rounded-lg border border-[#C8AA6E]/55 bg-[#09101D]/96 shadow-xl text-[#F0E6D2] ${
        collapsed ? 'px-2 py-1.5' : 'space-y-1.5 p-2.5'
      }`}
    >
      <section className={collapsed ? '' : 'border-b border-white/10 pb-1'}>
        <div className="flex items-center gap-1.5">
          {dragHandleProps && (
            <button
              type="button"
              data-hud-interactive="1"
              data-hud-drag-handle="champ-select-brief"
              aria-label="拖动选人速览卡位置（双击回正）"
              title="拖动调整位置（双击回正）"
              onMouseEnter={enterInteractive}
              onMouseLeave={leaveInteractive}
              className={`pointer-events-auto -ml-1 inline-flex h-6 w-5 shrink-0 items-center justify-center rounded text-[#94A3B8] hover:bg-white/10 hover:text-[#E2C992] touch-none focus-visible:outline focus-visible:outline-[#C8AA6E] ${
                dragging ? 'cursor-grabbing text-[#E2C992]' : 'cursor-grab'
              }`}
              {...dragHandleProps}
            >
              <GripVertical className="h-3.5 w-3.5" />
            </button>
          )}
          <strong className="truncate text-[15px] font-bold">
            {brief?.heroName ?? hero?.name ?? '英雄速览'}
          </strong>
          <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[11px] text-amber-200">
            {brief?.heroTier ?? hero?.tier ?? '—'}
          </span>
          <button
            type="button"
            data-hud-interactive="1"
            aria-label={collapsed ? '展开选人速览' : '收起选人速览'}
            aria-expanded={!collapsed}
            title={collapsed ? '展开选人速览' : '收起选人速览'}
            onClick={onToggleCollapsed}
            onMouseEnter={enterInteractive}
            onMouseLeave={leaveInteractive}
            className="pointer-events-auto ml-auto inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-[#C8AA6E] hover:bg-white/10 focus-visible:outline focus-visible:outline-[#C8AA6E]"
          >
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        {!collapsed && (
          <div className="break-words text-[12px] leading-snug text-[#5CF2E5]">
            {brief?.primaryStyleLabel ?? '流派载入中'}
            {brief?.secondaryStyleLabel ? ` / 副：${brief.secondaryStyleLabel}` : ''}
          </div>
        )}
      </section>
      {!collapsed && (
        <>
          <section className="border-b border-white/10 pb-1 text-[12px] leading-snug">
            <div>
              <span className="text-[#94A3B8]">技能：</span>
              {brief?.recommendedSpells ?? '闪现 + 雪球'}
              {brief?.skillOrder && <span> · {brief.skillOrder}</span>}
            </div>
            {brief?.skillOrderNotice && (
              <div className="text-amber-200">{brief.skillOrderNotice}</div>
            )}
            {brief?.modeModifierNotice && (
              <div className="text-emerald-200">{brief.modeModifierNotice}</div>
            )}
          </section>
          <section className="space-y-0.5 border-b border-white/10 pb-1">
            {(Object.keys(RARITY) as Array<keyof typeof RARITY>).map((rarity) => (
              <div key={rarity} className="flex min-h-[20px] items-start gap-1 text-[11.5px]">
                <span className={`w-8 shrink-0 pt-0.5 font-bold ${RARITY[rarity].color}`}>
                  {RARITY[rarity].label}
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap gap-1">
                  {(brief?.chaseAugments[rarity] ?? []).map((pick) => (
                    <span
                      key={pick.augmentId}
                      className="inline-flex min-w-0 max-w-full items-center gap-0.5 rounded bg-white/8 px-1 py-0.5"
                    >
                      {pick.iconUrl ? (
                        <img
                          src={pick.iconUrl}
                          alt=""
                          className="h-4 w-4 shrink-0 rounded-sm object-cover"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm bg-[#C8AA6E]/25 text-[9px] text-[#E2C992]"
                        >
                          {pick.name.slice(0, 1)}
                        </span>
                      )}
                      <span className="break-words">{pick.name}</span>
                      <b className="shrink-0 text-[#5CF2E5]">
                        +{(pick.deltaWinRate * 100).toFixed(1)}%
                      </b>
                    </span>
                  ))}
                  {!brief?.chaseAugments[rarity].length && (
                    <span className="text-[#64748B]">暂无达标样本</span>
                  )}
                </div>
              </div>
            ))}
          </section>
          <section className="space-y-0.5 text-[12px] leading-snug">
            <div className="flex items-center gap-1.5 tabular-nums">
              <span className="text-orange-200">AD {brief?.compSummary.adCount ?? 0}</span>
              <span className="text-sky-200">AP {brief?.compSummary.apCount ?? 0}</span>
              <span className="text-emerald-200">坦 {brief?.compSummary.tankCount ?? 0}</span>
            </div>
            {brief?.compSummary.warning && (
              <div className="break-words text-amber-200">⚠ {brief.compSummary.warning}</div>
            )}
            {swapHero &&
              bestSwap &&
              !brief?.teamCallout?.candidateHeroIds.includes(swapHero.id) && (
                <div className="break-words font-semibold text-[#5CF2E5]">
                  最值得换【{swapHero.name}】· {bestSwap.primaryStyleLabel} · {bestSwap.reason}
                </div>
              )}
            {brief?.teamCallout && (
              <div
                data-hud-role="team-swap-callout"
                className="min-w-0 break-words text-[11px] font-semibold leading-snug text-[#E2C992]"
              >
                {brief.teamCallout.headline}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
