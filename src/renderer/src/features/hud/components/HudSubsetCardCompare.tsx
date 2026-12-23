import React from 'react'
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import type { HeroMeta, SubsetCardCandidate, WindowBoundsRect } from '@shared/types'
import type { AllyTeamGapKind } from '@shared/tacticalTypes'

interface HudSubsetCardCompareProps {
  candidates: SubsetCardCandidate[]
  heroes: Record<string, HeroMeta>
  clientEffective: WindowBoundsRect
  hudUiScale: number
  collapsed?: boolean
  onToggleCollapsed?: () => void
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

export const HudSubsetCardCompare: React.FC<HudSubsetCardCompareProps> = ({
  candidates,
  heroes,
  clientEffective,
  hudUiScale,
  collapsed = false,
  onToggleCollapsed,
  enterInteractive,
  leaveInteractive
}) => {
  if (candidates.length === 0) return null

  const scale = Math.max(0.76, Math.min(1.18, hudUiScale))
  const count = candidates.length
  const maxContainerWidth = Math.max(260, (clientEffective.width - 32) / scale)
  const preferredCardWidth = count >= 3 ? 216 : 244
  const gapPx = 8
  const cardWidth = Math.max(
    168,
    Math.min(preferredCardWidth, Math.floor((maxContainerWidth - 20 - gapPx * (count - 1)) / count))
  )
  const totalWidth = Math.min(
    maxContainerWidth,
    collapsed ? 248 : cardWidth * count + gapPx * (count - 1) + 20
  )
  const centerX = Math.round(clientEffective.x + clientEffective.width / 2)
  const topY = Math.round(clientEffective.y + Math.max(10, clientEffective.height * 0.045))

  return (
    <div
      data-hud-role="subset-card-compare"
      aria-label="开局候选英雄卡片对比"
      style={{
        left: `${centerX}px`,
        top: `${topY}px`,
        width: `${totalWidth}px`,
        transform: `translateX(-50%) scale(${scale})`,
        transformOrigin: 'top center'
      }}
      className="pointer-events-none absolute z-30 rounded-lg border border-[#C8AA6E]/60 bg-[#09101D]/96 p-2 text-[#F0E6D2] shadow-2xl"
    >
      <div
        className={`flex items-center gap-1.5 ${collapsed ? '' : 'border-b border-white/10 pb-1.5'}`}
      >
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#5CF2E5]" />
        <strong className="truncate text-[12.5px] font-bold text-[#F0E6D2]">
          开局选卡对比 · {count} 选 1
        </strong>
        <span className="truncate text-[11px] text-[#94A3B8]">请在客户端点击想玩的英雄卡片</span>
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
            className="pointer-events-auto ml-auto inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[#C8AA6E] hover:bg-white/10 focus-visible:outline focus-visible:outline-[#C8AA6E]"
          >
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {!collapsed && (
        <div
          className="mt-2 grid items-stretch"
          style={{
            gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
            gap: `${gapPx}px`
          }}
        >
          {candidates.map((card) => {
            const meta = heroes[card.heroId]
            const hasStats = (meta?.games ?? 0) > 0
            return (
              <div
                key={`subset-card-${card.heroId}`}
                data-hud-subset-card={card.heroId}
                className={`flex min-w-0 flex-col rounded-md border p-2 ${
                  card.recommended
                    ? 'border-[#0AC8B9]/75 bg-[#0C222D]/90'
                    : 'border-white/10 bg-[#0D1626]/88'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  {meta?.avatarUrl ? (
                    <img
                      src={meta.avatarUrl}
                      alt=""
                      className="h-7 w-7 shrink-0 rounded border border-[#C8AA6E]/45 object-cover"
                    />
                  ) : (
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#C8AA6E]/45 bg-[#162235] text-[11px] font-bold text-[#E2C992]">
                      {card.heroName.slice(0, 1)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <strong className="truncate text-[13px] font-bold">{card.heroName}</strong>
                      <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-200">
                        {card.tier}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-[11px] tabular-nums">
                      <span className="font-bold text-[#F0E6D2]">
                        {hasStats ? `${(card.winRate * 100).toFixed(1)}%` : '暂无样本'}
                      </span>
                      <span
                        className={`truncate font-semibold ${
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
                    <span className="shrink-0 self-start rounded bg-[#0AC8B9]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#5CF2E5]">
                      推荐
                    </span>
                  )}
                </div>

                <div className="mt-1.5 border-t border-white/10 pt-1 text-[11px] leading-snug">
                  <div className="truncate text-[#5CF2E5]">
                    {card.primaryStyleLabel}
                    {card.secondaryStyleLabel ? ` / ${card.secondaryStyleLabel}` : ''}
                  </div>
                  {card.recommendedSpells && (
                    <div className="truncate text-[#CBD5E1]">
                      <span className="text-[#94A3B8]">技能：</span>
                      {card.recommendedSpells}
                    </div>
                  )}
                  {card.matchedGap && (
                    <div className="truncate text-amber-200">
                      阵容契合：{TEAM_GAP_LABELS[card.matchedGap]}
                    </div>
                  )}
                  {card.modeModifierNotice && (
                    <div className="truncate text-emerald-200">{card.modeModifierNotice}</div>
                  )}
                </div>

                <div className="mt-1.5 border-t border-white/10 pt-1 text-[10.5px]">
                  <div className="mb-0.5 text-[#94A3B8]">核心追梦海克斯</div>
                  {card.topAugments.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {card.topAugments.map((aug) => (
                        <span
                          key={aug.augmentId}
                          className="inline-flex max-w-full items-center gap-0.5 rounded bg-white/8 px-1 py-0.5"
                        >
                          <span className={`truncate ${RARITY_COLOR[aug.rarity]}`}>{aug.name}</span>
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
      )}
    </div>
  )
}
