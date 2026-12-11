import type { UserPreferences } from '@shared/types'
import { Crown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function HudAppearancePreview({ prefs }: { prefs: UserPreferences }) {
  const surface = prefs.overlayOpacity === 'clear'
    ? 'bg-black/42 backdrop-blur-[2px] border-accent/65'
    : prefs.overlayOpacity === 'glass'
      ? 'bg-[#072230]/74 backdrop-blur-md border-accent'
      : 'bg-[#072230]/96 border-accent shadow-[0_0_18px_rgba(10,200,185,0.28)]'
  const cardPlaceholder = (
    <div className="w-56 h-10 rounded border border-dashed border-primary/40 bg-black/35 flex items-center justify-center text-2xs text-muted-foreground">
      [ 游戏内海克斯卡片区域 ]
    </div>
  )
  return (
    <Card className="overflow-hidden border-primary/35">
      <CardHeader className="bg-[#09101d]">
        <div>
          <CardTitle>实时外观预览（所见即所得）</CardTitle>
          <CardDescription>
            当前倍率 {Math.round(prefs.hudScale * 100)}% ·{' '}
            {prefs.overlayOpacity === 'solid' ? '实心暗金高对比'
              : prefs.overlayOpacity === 'glass' ? '毛玻璃半透' : '极简纯字通透'}{' '}
            · {prefs.hudDensity === 'compact' ? '精简推荐档' : '新手详尽解说档'}
          </CardDescription>
        </div>
        <CardAction>
          <Badge variant="cyan">
            偏移 X:{prefs.hudOffsetX >= 0 ? `+${prefs.hudOffsetX}` : prefs.hudOffsetX}% / Y:
            {prefs.hudOffsetY >= 0 ? `+${prefs.hudOffsetY}` : prefs.hudOffsetY}%
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="relative h-48 bg-gradient-to-br from-[#0e1d33] via-[#091322] to-[#1a1429] flex items-center justify-center overflow-hidden p-4">
        <div className="absolute inset-0 opacity-20 pointer-events-none" style={{
          backgroundImage: 'radial-gradient(circle at 50% 50%, rgba(10, 200, 185, 0.35), transparent 65%)'
        }} />
        <div style={{
          transform: `translate(${prefs.hudOffsetX * 3}px, ${prefs.hudOffsetY * 2}px) scale(${prefs.hudScale})`
        }} className="transition-transform duration-150 flex flex-col items-center gap-2">
          {prefs.badgePosition === 'bottom' && cardPlaceholder}
          <div className={`w-68 rounded-xl px-3.5 py-2 border flex flex-col gap-1 transition-all ${surface}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded bg-accent text-accent-foreground text-2xs font-extrabold flex items-center gap-0.5">
                  <Crown className="size-3" />首选
                </span>
                <span className="text-xs font-bold text-foreground">珠光护手</span>
              </div>
              <div className="tabular-nums">
                <span className="text-[9px] text-muted-foreground mr-1">推荐分</span>
                <span className="font-extrabold text-sm text-foreground">56.8分</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-2xs">
              <span className="font-semibold text-[#5cf2e5]">单卡观测表现较高</span>
              <span className="text-2xs px-1.5 py-0.5 rounded bg-white/10 text-[#94A3B8]">5.2k场</span>
            </div>
            <div className="text-2xs text-[#f9c76b] truncate">🔥 爽局质变 · 机制提示</div>
            <div className="text-2xs text-[#c8c1b2] truncate">基准54.4 · 局势+2.4</div>
            <div className="text-2xs text-[#5cf2e5] truncate">
              若选【珠光护手】：AP 技能输出<span className="text-[#94A3B8]"> · 机制预览</span>
            </div>
          </div>
          {prefs.badgePosition === 'top' && cardPlaceholder}
        </div>
      </CardContent>
    </Card>
  )
}
