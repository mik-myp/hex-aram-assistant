import React from 'react'
import type { HeroAugmentStat, ItemMeta, AugmentMeta } from '@shared/types'
import { VERDICT_STYLE } from './heroGuideStyles'

export function HeroGuideHover({ hoveredAug, hoveredItem, augments }: { hoveredAug: HeroAugmentStat | null; hoveredItem: ItemMeta | null; augments: Record<string, AugmentMeta> }) {
  return <>
{(hoveredAug || hoveredItem) && (
        <div className="fixed bottom-5 right-6 z-50 w-104 p-4 rounded-xl bg-[#0c1526]/98 border border-primary/60 shadow-2xl pointer-events-none space-y-2.5">
          {hoveredItem && (
            <>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <img src={hoveredItem.iconUrl} alt="" className="w-10 h-10 rounded border border-primary/45" />
                  <div>
                    <div className="text-sm font-bold text-foreground">{hoveredItem.name}</div>
                    <div className="text-xs text-secondary-foreground font-medium">总价 {hoveredItem.totalGold} 金币</div>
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
                <div className="flex items-center gap-2.5">
                  {augments[hoveredAug.augmentId].iconUrl && (
                    <img
                      src={augments[hoveredAug.augmentId].iconUrl}
                      alt=""
                      className="w-10 h-10 rounded bg-black/50 p-0.5 border border-white/20"
                    />
                  )}
                  <div>
                    <div className="text-sm font-bold text-foreground">
                      {augments[hoveredAug.augmentId].name}
                    </div>
                    <div className="text-xs text-muted-foreground tabular-nums">
                      样本 {hoveredAug.games.toLocaleString()} 局{hoveredAug.lowSample ? ' · 低样本' : ''} · 点击查看英雄参考
                    </div>
                  </div>
                </div>
                <span
                  className={`text-xs px-2 py-0.5 rounded border font-semibold ${
                    VERDICT_STYLE[hoveredAug.verdict]
                  }`}
                >
                  {hoveredAug.verdictLabel}
                </span>
              </div>
              <p className="text-sm text-[#e6edf6] leading-relaxed">
                {augments[hoveredAug.augmentId].desc}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                观测胜率 {(hoveredAug.rawWinRate * 100).toFixed(1)}% · 平滑 {(hoveredAug.smoothedWinRate * 100).toFixed(1)}%；结算持有统计，非选择收益
              </p>
              {hoveredAug.boundItems && hoveredAug.boundItems.length > 0 && (
                <div className="pt-1 text-xs text-[#5CF2E5] font-medium">
                  分路线首件参考（择一，非购买顺序）：
                  {hoveredAug.boundItems
                    .map((bi) => `${bi.style === '不拆' ? '未区分流派' : bi.style || '未区分流派'}：${bi.name}（${bi.games}局${bi.lowSample ? '·低样本' : ''}）`)
                    .join(' / ')}
                </div>
              )}
            </>
          )}
        </div>
      )}
  </>
}
