export type EffectiveBuildStyle = 'AP' | 'AD_CRIT' | 'AD_ONHIT' | 'AD_CASTER' | 'TANK' | 'SUPPORT'
export type PlayTempo = 'attacks' | 'abilities' | 'ultimate' | 'frontline' | 'support'

export interface BuildRouteDecision {
  id: string
  style: EffectiveBuildStyle
  tempo: PlayTempo
  title: string
  source: 'hero-default' | 'augments' | 'items' | 'manual' | 'team' | 'transformation'
  pivotSuggestion?: {
    targetStyle: EffectiveBuildStyle
    routeId: string
    title: string
    reason: string
  }
  evidence: string[]
  warning: string | null
  itemIds: string[]
  bootId: string
  playstyleTip: string
}

/** A row is an alternative first item within a style, never a multi-item purchase sequence. */
export interface BoundItemEvidence {
  style?: string
  styleHolders?: number
  lowSample?: boolean
}

export interface BoundItemRecommendation extends BoundItemEvidence {
  itemId: string
  name: string
  winRate: number
  games: number
}

export type BoundItemRow = [string, string, number, number, BoundItemEvidence?]

export interface AugmentSelectionState {
  phase: 'unobserved' | 'offered' | 'dismissed' | 'confirmed'
  milestone: number
  offerId: string
  candidateIds: string[]
}

export interface ShoppingAvailability {
  status: 'blocked' | 'planning' | 'ready'
  reason: string
}
