import React from 'react'
import type { ItemMeta, TacticalAdvice } from '@shared/types'
import { shopItemSearchLabel } from '@shared/shopSearch'

interface HudFountainBuyNowRowProps {
  advice: TacticalAdvice
  items: Record<string, ItemMeta>
  onCopyShopItemName: (name: string) => void
}

export const HudFountainBuyNowRow: React.FC<HudFountainBuyNowRowProps> = ({ advice, items, onCopyShopItemName }) => {
  const plan = advice.fountainShopping
  const target = plan ? items[plan.targetItemId] : undefined
  const isReady = advice.shopping.status === 'ready'
  if (!plan || !target || advice.shopping.status === 'blocked') return null
  if (plan.canCompleteNow) return (
    <button type="button" onClick={() => onCopyShopItemName(target.name)} title="点击复制装备名；商店可输入拼音首字母搜索"
      className="w-full flex items-center gap-2 rounded-md border border-[#0AC8B9]/65 bg-[#0AC8B9]/12 p-2 text-left text-[11px] text-[#5CF2E5] hover:bg-[#0AC8B9]/20 cursor-pointer">
      <img src={target.iconUrl} alt="" className="h-8 w-8 rounded" />
      <span className="min-w-0"><b>{isReady ? '金币够！点击复制' : '回城可买'}【{shopItemSearchLabel(target.name)}】{isReady ? '' : '· 点击复制'}</b>
        <span className="block text-[9px] text-[#94A3B8]">商店可输入拼音首字母搜索</span></span>
    </button>
  )
  if (plan.recommendedComponents.length) return (
    <div className="rounded-md border border-amber-400/35 bg-amber-500/8 p-2 space-y-1.5">
      <div className="text-[10px] font-semibold text-amber-200">差 {plan.targetGoldRemaining.toLocaleString()} 金合【{target.name}】· {isReady ? '现在能买' : '回城可买'}</div>
      <div className="flex gap-1.5">
        {plan.recommendedComponents.map((option, index) => {
          const item = items[option.itemId]
          if (!item) return null
          return <button key={`${option.itemId}-${index}`} type="button" data-hud-role="buy-now-component" title={`${option.reason}；点击复制，商店可输入拼音首字母搜索`}
            onClick={() => onCopyShopItemName(item.name)}
            className="min-w-0 flex-1 rounded border border-white/15 bg-[#101B2A] px-1.5 py-1 text-left hover:border-[#0AC8B9] cursor-pointer">
            <span className="flex items-center gap-1.5"><img src={item.iconUrl} alt="" className="h-6 w-6 rounded" />
              <span className="min-w-0"><b className="block truncate text-[10px] text-[#F0E6D2]">{shopItemSearchLabel(item.name)}</b>
                <span className="text-[9px] text-[#5CF2E5]">{option.cost.toLocaleString()} 金</span>
                {option.combinesOwned && <span className="ml-1 rounded bg-emerald-500/15 px-1 text-[8px] text-emerald-200">合已有件</span>}
              </span>
            </span>
          </button>
        })}
      </div>
    </div>
  )
  if (plan.freeSlots === 0) return <p className="rounded bg-white/5 px-2 py-1 text-[10px] text-amber-200">装备栏已满，存钱合整件或先升级已有小件</p>
  return <p className="rounded bg-white/5 px-2 py-1 text-[10px] text-[#94A3B8]">当前金币还不够购买可合成的小件</p>
}
