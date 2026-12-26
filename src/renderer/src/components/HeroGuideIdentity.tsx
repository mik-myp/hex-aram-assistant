import React, { useState } from 'react'
import { Scale, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { TIER_STYLE } from './TierRadar'
import type { HeroMeta, HeroSkillBalanceAdjustment } from '@shared/types'

interface HeroGuideIdentityProps {
  hero: HeroMeta
  bestSpellLabel?: string
  skillBalance?: HeroSkillBalanceAdjustment[]
  skillOrders?: Array<{ order: string; games: number; winRate: number; pickShare: number }>
  isFavorite: boolean
  onToggleFavorite: () => void
}

const DIRECTION_STYLE: Record<
  HeroSkillBalanceAdjustment['direction'],
  { label: string; badge: string }
> = {
  buff: { label: '加强', badge: 'bg-emerald-500/18 text-emerald-300 border-emerald-400/40' },
  nerf: { label: '削弱', badge: 'bg-rose-500/18 text-rose-300 border-rose-400/40' },
  adjust: { label: '调整', badge: 'bg-amber-500/18 text-amber-200 border-amber-400/40' }
}

export const HeroGuideIdentity: React.FC<HeroGuideIdentityProps> = ({
  hero,
  bestSpellLabel,
  skillBalance,
  skillOrders,
  isFavorite,
  onToggleFavorite
}) => {
  const [balanceOpen, setBalanceOpen] = useState(false)
  const isCnObservedSkill = Boolean(hero.skillOrderSource?.includes('国服海斗实测'))
  const hasBalance = Boolean(skillBalance && skillBalance.length > 0)
  const skillOrderTooltip =
    skillOrders && skillOrders.length > 0
      ? `${hero.skillOrderSource || '海斗实测加点'}：${skillOrders
          .map(
            (row) =>
              `${row.order}（${(row.pickShare * 100).toFixed(0)}%选取 · ${(row.winRate * 100).toFixed(1)}%胜率 · ${row.games}局）`
          )
          .join(' | ')}`
      : hero.skillOrderSource || '技能加点参考'

  return (
    <div className="flex flex-col gap-1 min-w-0">
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="font-runeterra text-xl font-bold tracking-tight text-foreground leading-none">
          {hero.name}
        </h1>
        <span
          className={`text-[11px] px-1.5 py-0.5 rounded-md border font-bold leading-none ${TIER_STYLE[hero.tier]}`}
        >
          {hero.tier}
        </span>
        <span className="text-base font-bold text-accent tabular-nums leading-none">
          {(hero.smoothedWinRate * 100).toFixed(1)}%
        </span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={onToggleFavorite}
          title="设为本命英雄（选人时原位 HUD 高亮提醒）"
          className={`ml-0.5 h-auto px-2 py-0.5 text-[11px] ${
            isFavorite
              ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 font-semibold hover:bg-amber-500/30 hover:text-amber-200'
              : 'bg-[#101a2d] text-muted-foreground border-white/12 hover:text-foreground hover:border-primary/40'
          }`}
        >
          <Star
            data-icon="inline-start"
            className={`size-3 ${isFavorite ? 'fill-amber-300' : ''}`}
          />
          <span>{isFavorite ? '本命' : '收藏'}</span>
        </Button>
      </div>

      {(hero.skillOrder || bestSpellLabel || hasBalance) && (
        <div className="flex items-center gap-2 flex-wrap text-xs">
          {hero.skillOrder && (
            <span
              title={skillOrderTooltip}
              className={`text-[11px] px-2 py-0.5 rounded-md border font-medium ${
                isCnObservedSkill
                  ? 'bg-accent/14 text-accent border-accent/35'
                  : 'bg-primary/14 text-secondary-foreground border-primary/30'
              }`}
            >
              {isCnObservedSkill ? '海斗实测加点 ' : '加点 '}
              {hero.skillOrder}
            </span>
          )}
          {bestSpellLabel && (
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.04] text-[#c5d1e2] border border-white/[0.08]">
              {bestSpellLabel}
            </span>
          )}
          {hasBalance && (
            <button
              type="button"
              onClick={() => setBalanceOpen(true)}
              title="查看 Riot 官方海克斯大乱斗技能级平衡参数改动"
              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-200 border border-amber-400/35 hover:bg-amber-500/22 cursor-pointer transition font-medium"
            >
              <Scale className="size-3 shrink-0" />
              <span>海斗平衡改动 · {skillBalance!.length}</span>
            </button>
          )}
        </div>
      )}

      {hasBalance && (
        <Dialog open={balanceOpen} onOpenChange={setBalanceOpen}>
          <DialogContent className="sm:max-w-[540px] border-primary/35 bg-[#09111f] text-foreground p-5 space-y-3.5">
            <div className="space-y-1">
              <DialogTitle className="flex items-center gap-2 text-base font-bold text-[#F0E6D2]">
                <Scale className="size-4 text-amber-300" />
                <span>{hero.name} · 海克斯大乱斗技能平衡参数</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                提取自 Riot 官方客户端游戏数据（Kiwi / ARAM 模式覆盖值），对比召唤师峡谷基础数值。
              </DialogDescription>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#070c16]">
              {skillBalance!.map((adj, idx) => {
                const dir = DIRECTION_STYLE[adj.direction]
                return (
                  <div
                    key={`${adj.slot}-${adj.metric}-${idx}`}
                    className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-primary/20 border border-primary/40 text-[11px] font-bold text-[#F0E6D2] shrink-0">
                          {adj.slot}
                        </span>
                        <span className="font-semibold text-foreground">{adj.skillName}</span>
                        <span className="text-muted-foreground">· {adj.metric}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded border font-semibold ${dir.badge}`}
                        >
                          {dir.label}
                        </span>
                      </div>
                      {adj.baseValue && (
                        <div className="text-[11px] text-muted-foreground tabular-nums pl-6.5">
                          峡谷原值：{adj.baseValue}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="font-bold text-accent">{adj.value}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {adj.mode === 'Kiwi' ? '海斗专属' : '大乱斗通用'}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
