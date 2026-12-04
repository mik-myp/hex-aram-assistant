import type { AugmentRarity, AugmentVerdict } from '@shared/types'

export const RARITY_LABEL: Record<AugmentRarity, string> = {
  prismatic: '棱彩',
  gold: '黄金',
  silver: '白银'
}

export const RARITY_BADGE: Record<AugmentRarity, string> = {
  prismatic: 'bg-purple-500/20 text-purple-200 border-purple-400/50',
  gold: 'bg-amber-500/20 text-amber-200 border-amber-400/50',
  silver: 'bg-slate-400/15 text-slate-200 border-slate-400/40'
}

export const VERDICT_STYLE: Record<AugmentVerdict, string> = {
  'S+': 'bg-[#0AC8B9]/20 text-[#5CF2E5] border-[#0AC8B9]/50',
  S: 'bg-[#C8AA6E]/25 text-[#F5E2B8] border-[#C8AA6E]/55',
  A: 'bg-slate-700/45 text-slate-200 border-slate-500/35',
  B: 'bg-slate-800/60 text-slate-400 border-slate-600/25',
  TRAP: 'bg-rose-600/20 text-rose-300 border-rose-500/45'
}

