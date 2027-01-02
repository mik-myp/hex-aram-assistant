import type { AugmentMeta, SituationalAugmentEval, UserPreferences } from '@shared/types'
import { SpatialCardBadge } from '@/features/hud/components/SpatialCardBadge'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card'

export const PREVIEW_AUGMENT: AugmentMeta = {
  id: 'preview-jeweled-gauntlet',
  name: '珠光护手',
  rarity: 'gold',
  desc: '你的技能可以暴击。',
  iconUrl: '',
  tags: ['AP', 'crit'],
  pinyinFull: 'zhuguanghushou',
  pinyinInitials: 'zghs'
}
export const PREVIEW_CANDIDATE: SituationalAugmentEval = {
  augmentId: PREVIEW_AUGMENT.id,
  isRecommendedPick: true,
  hasConflict: false,
  rankingScore: 56.8,
  baselineScore: 54.4,
  ruleAdjustment: 2.4,
  verdict: 'S',
  verdictLabel: '优先考虑',
  primaryTag: '单卡观测表现较高',
  statistics: {
    games: 5200,
    wins: 2850,
    observedWinRate: 0.548,
    smoothedWinRate: 0.544,
    deltaFromHero: 0.024,
    lowSample: false
  },
  funSignal: { level: 'high', label: '爽局质变', reason: '技能暴击带来爆发提升' },
  routeFitTag: 'AP 技能输出',
  situationReasons: ['技能暴击与当前输出路线契合'],
  routePreview: {
    title: '若选【珠光护手】：AP 技能输出',
    itemIds: [],
    reason: '继续围绕技能伤害选择装备',
    warning: null
  }
}

export function HudAppearancePreview({ prefs }: { prefs: UserPreferences }) {
  const cardPlaceholder = (
    <div className="w-64 h-10 rounded border border-dashed border-primary/40 bg-black/35 flex items-center justify-center text-2xs text-muted-foreground">
      游戏内海克斯卡片区域
    </div>
  )
  return (
    <Card className="overflow-hidden border-primary/35">
      <CardHeader className="bg-[#09101d]">
        <div>
          <CardTitle>实时外观预览（所见即所得）</CardTitle>
          <CardDescription>
            当前倍率 {Math.round(prefs.hudScale * 100)}% ·{' '}
            {prefs.overlayOpacity === 'solid'
              ? '实心暗金高对比'
              : prefs.overlayOpacity === 'glass'
                ? '毛玻璃半透'
                : '极简纯字通透'}{' '}
            ·{' '}
            {prefs.hudDensity === 'minimal'
              ? '极简无扰档'
              : prefs.hudDensity === 'compact'
                ? '精简推荐档'
                : '新手详尽解说档'}{' '}
            · {prefs.badgePosition === 'top' ? '卡片上方贴标' : '卡片下方贴标'}
          </CardDescription>
        </div>
        <CardAction>
          <Badge variant="cyan">
            偏移 X:{prefs.hudOffsetX >= 0 ? '+' : ''}
            {prefs.hudOffsetX}% / Y:{prefs.hudOffsetY >= 0 ? '+' : ''}
            {prefs.hudOffsetY}%
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="relative min-h-64 bg-gradient-to-br from-[#0e1d33] via-[#091322] to-[#1a1429] flex items-center justify-center overflow-hidden p-5">
        <div
          data-hud-preview="1"
          className="w-[304px] shrink-0 flex flex-col items-center gap-2 transition-transform duration-150"
          style={{
            transform:
              'translate(' +
              prefs.hudOffsetX * 3 +
              'px, ' +
              prefs.hudOffsetY * 2 +
              'px) scale(' +
              prefs.hudScale +
              ')'
          }}
        >
          {prefs.badgePosition === 'bottom' && cardPlaceholder}
          <SpatialCardBadge
            meta={PREVIEW_AUGMENT}
            ev={PREVIEW_CANDIDATE}
            isBest
            isTrap={false}
            opacityMode={prefs.overlayOpacity}
            densityMode={prefs.hudDensity}
          />
          {prefs.badgePosition === 'top' && cardPlaceholder}
        </div>
      </CardContent>
    </Card>
  )
}
