import React from 'react'
import { Star } from 'lucide-react'
import { TIER_STYLE } from './TierRadar'
import type { HeroMeta } from '@shared/types'

interface HeroGuideIdentityProps {
  hero: HeroMeta
  bestSpellLabel?: string
  isFavorite: boolean
  onToggleFavorite: () => void
}

export const HeroGuideIdentity: React.FC<HeroGuideIdentityProps> = ({
  hero,
  bestSpellLabel,
  isFavorite,
  onToggleFavorite
}) => (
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
      <button
        type="button"
        onClick={onToggleFavorite}
        title="设为本命英雄（选人时原位 HUD 高亮提醒）"
        className={`ml-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] cursor-pointer transition ${
          isFavorite
            ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 font-semibold'
            : 'bg-[#101a2d] text-muted-foreground border-white/12 hover:text-foreground hover:border-primary/40'
        }`}
      >
        <Star className={`w-3 h-3 ${isFavorite ? 'fill-amber-300' : ''}`} />
        <span>{isFavorite ? '本命' : '收藏'}</span>
      </button>
    </div>

    {(hero.skillOrder || bestSpellLabel) && (
      <div className="flex items-center gap-2 flex-wrap text-xs">
        {hero.skillOrder && (
          <span
            title={hero.skillOrderSource || '技能加点参考'}
            className="text-[11px] px-2 py-0.5 rounded-md bg-primary/14 text-secondary-foreground border border-primary/30 font-medium"
          >
            加点 {hero.skillOrder}
          </span>
        )}
        {bestSpellLabel && (
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.04] text-[#c5d1e2] border border-white/[0.08]">
            {bestSpellLabel}
          </span>
        )}
      </div>
    )}
  </div>
)
