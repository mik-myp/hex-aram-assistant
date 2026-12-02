import React from 'react'
import type { ChampSelectBrief, BenchSuggestion, HeroMeta, WindowBoundsRect } from '@shared/types'

interface HudChampSelectBriefCardProps {
  brief?: ChampSelectBrief
  hero?: HeroMeta
  benchList: BenchSuggestion[]
  heroes: Record<string, HeroMeta>
  clientEffective: WindowBoundsRect
  hudUiScale: number
}

const RARITY: Record<'prismatic' | 'gold' | 'silver', { label: string; color: string }> = {
  prismatic: { label: '棱彩', color: 'text-fuchsia-200' },
  gold: { label: '黄金', color: 'text-amber-200' },
  silver: { label: '白银', color: 'text-sky-200' }
}

export const HudChampSelectBriefCard: React.FC<HudChampSelectBriefCardProps> = ({
  brief, hero, benchList, heroes, clientEffective, hudUiScale
}) => {
  const bestSwap = hero && benchList.filter(row => row.score > hero.smoothedWinRate + 0.015)
    .sort((a, b) => b.score - a.score)[0]
  const swapHero = bestSwap ? heroes[bestSwap.heroId] : undefined
  const left = Math.round(clientEffective.x + (192 / 1920) * clientEffective.width)
  const top = Math.round(clientEffective.y + (260 / 1080) * clientEffective.height)
  return (
    <div data-hud-role="champ-select-brief" aria-label="选人速览卡"
      style={{ left, top, transform: `scale(${hudUiScale})`, transformOrigin: 'top left' }}
      className="absolute z-30 pointer-events-none w-[264px] rounded-lg border border-[#C8AA6E]/55 bg-[#09101D]/94 p-2 shadow-xl text-[#F0E6D2] space-y-1">
      <section className="border-b border-white/10 pb-1">
        <div className="flex items-center gap-1.5">
          <strong className="truncate text-[12px]">{brief?.heroName ?? hero?.name ?? '英雄速览'}</strong>
          <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[9px] text-amber-200">{brief?.heroTier ?? hero?.tier ?? '—'}</span>
        </div>
        <div className="truncate text-[9px] text-[#5CF2E5]">
          {brief?.primaryStyleLabel ?? '流派载入中'}{brief?.secondaryStyleLabel ? ` / 副：${brief.secondaryStyleLabel}` : ''}
        </div>
      </section>
      <section className="border-b border-white/10 pb-1 text-[9px] leading-snug">
        <div><span className="text-[#94A3B8]">技能：</span>{brief?.recommendedSpells ?? '闪现 + 雪球'}
          {brief?.skillOrder && <span> · {brief.skillOrder}</span>}</div>
        {brief?.skillOrderNotice && <div className="text-amber-200">{brief.skillOrderNotice}</div>}
        {brief?.modeModifierNotice && <div className="text-emerald-200">{brief.modeModifierNotice}</div>}
      </section>
      <section className="space-y-0.5 border-b border-white/10 pb-1">
        {(Object.keys(RARITY) as Array<keyof typeof RARITY>).map(rarity => (
          <div key={rarity} className="flex min-h-[17px] items-center gap-1 text-[8px]">
            <span className={`w-7 shrink-0 font-bold ${RARITY[rarity].color}`}>{RARITY[rarity].label}</span>
            <div className="flex min-w-0 gap-1 overflow-hidden">
              {(brief?.chaseAugments[rarity] ?? []).map(pick => (
                <span key={pick.augmentId} title={`${pick.games} 场单卡样本`} className="inline-flex min-w-0 items-center gap-0.5 rounded bg-white/8 px-1">
                  <img src={pick.iconUrl} alt="" className="h-3 w-3 rounded-sm" />
                  <span className="max-w-[82px] truncate">{pick.name}</span>
                  <b className="shrink-0 text-[#5CF2E5]">+{(pick.deltaWinRate * 100).toFixed(1)}%</b>
                </span>
              ))}
              {!(brief?.chaseAugments[rarity].length) && <span className="text-[#64748B]">暂无达标样本</span>}
            </div>
          </div>
        ))}
      </section>
      <section className="space-y-0.5 text-[9px]">
        <div className="flex items-center gap-1.5 tabular-nums">
          <span className="text-orange-200">AD {brief?.compSummary.adCount ?? 0}</span>
          <span className="text-sky-200">AP {brief?.compSummary.apCount ?? 0}</span>
          <span className="text-emerald-200">坦 {brief?.compSummary.tankCount ?? 0}</span>
        </div>
        {brief?.compSummary.warning && <div className="truncate text-amber-200">⚠ {brief.compSummary.warning}</div>}
        {swapHero && bestSwap && <div className="truncate font-semibold text-[#5CF2E5]" title={bestSwap.reason}>
          最值得换【{swapHero.name}】· {bestSwap.primaryStyleLabel} · {bestSwap.reason}
        </div>}
      </section>
    </div>
  )
}
