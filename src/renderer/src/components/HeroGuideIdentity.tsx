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
  <div className="flex items-center gap-2">
    <h1 className="font-runeterra text-lg font-bold text-foreground">{hero.name}</h1>
    <span className={`text-2xs px-1.5 py-0.2 rounded border font-bold ${TIER_STYLE[hero.tier]}`}>
      {hero.tier}
    </span>
    <span className="text-sm font-bold text-accent tabular-nums">
      {(hero.smoothedWinRate * 100).toFixed(1)}%
    </span>
    {hero.skillOrder && (
      <span
        title={hero.skillOrderSource || '技能加点参考'}
        className="text-2xs px-2 py-0.5 rounded bg-primary/15 text-secondary-foreground border border-primary/35 font-medium"
      >
        {hero.skillOrder}
      </span>
    )}
    {bestSpellLabel && <span className="text-xs text-muted-foreground">{bestSpellLabel}</span>}
    <button
      onClick={onToggleFavorite}
      title="设为本命英雄（选人时原位 HUD 高亮提醒）"
      className={`p-1 rounded border cursor-pointer transition ${
        isFavorite
          ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
          : 'bg-[#121C2D] text-muted-foreground border-white/15 hover:text-foreground'
      }`}
    >
      <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-300' : ''}`} />
    </button>
  </div>
)
