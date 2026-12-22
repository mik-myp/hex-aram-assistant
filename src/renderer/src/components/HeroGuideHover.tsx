import React from 'react'
import type { HeroAugmentStat, ItemMeta, AugmentMeta } from '@shared/types'
import { VERDICT_STYLE } from './heroGuideStyles'

export function HeroGuideHover({
  hoveredAug,
  hoveredItem,
  augments
}: {
  hoveredAug: HeroAugmentStat | null
  hoveredItem: ItemMeta | null
  augments: Record<string, AugmentMeta>
}) {
  return (
    <>
      {(hoveredAug || hoveredItem) && (
        <div className="fixed bottom-11 right-6 z-50 w-104 overflow-hidden rounded-xl bg-[#0a1324]/98 border border-primary/50 shadow-[0_20px_50px_rgba(0,0,0,0.65)] pointer-events-none">
          <div className="h-0.5 w-full bg-gradient-to-r from-primary via-accent to-primary/40" />
          <div className="p-4 space-y-2.5">
            {hoveredItem && (
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <img
                      src={hoveredItem.iconUrl}
                      alt=""
                      className="w-11 h-11 rounded-lg border border-primary/45"
                    />
                    <div>
                      <div className="text-sm font-bold text-foreground">{hoveredItem.name}</div>
                      <div className="text-xs text-secondary-foreground font-medium tabular-nums">
                        总价 {hoveredItem.totalGold} 金币
                      </div>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-[#dbe4f0] leading-relaxed whitespace-pre-line">
                  {hoveredItem.fullDesc || hoveredItem.brief || '标准传说装备'}
                </p>
              </>
            )}

            {hoveredAug && !hoveredItem && augments[hoveredAug.augmentId] && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    {augments[hoveredAug.augmentId].iconUrl && (
                      <img
                        src={augments[hoveredAug.augmentId].iconUrl}
                        alt=""
                        className="w-11 h-11 rounded-lg bg-black/50 p-0.5 border border-white/20"
                      />
                    )}
                    <div>
                      <div className="text-sm font-bold text-foreground">
                        {augments[hoveredAug.augmentId].name}
                      </div>
                      <div className="text-xs text-muted-foreground tabular-nums">
                        样本 {hoveredAug.games.toLocaleString()} 局
                        {hoveredAug.lowSample ? ' · 低样本' : ''} · 点击查看英雄参考
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-xs px-2 py-0.5 rounded-md border font-semibold ${
                      VERDICT_STYLE[hoveredAug.verdict]
                    }`}
                  >
                    {hoveredAug.verdictLabel}
                  </span>
                </div>
                <p className="text-sm text-[#e6edf6] leading-relaxed">
                  {augments[hoveredAug.augmentId].desc}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums border-t border-white/[0.06] pt-2">
                  观测胜率 {(hoveredAug.rawWinRate * 100).toFixed(1)}% · 平滑{' '}
                  {(hoveredAug.smoothedWinRate * 100).toFixed(1)}%；结算持有统计，非选择收益
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
