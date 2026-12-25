import { useState } from 'react'
import type { ItemMeta } from '@shared/types'
import type { ItemRecipe } from '@shared/seedExtensions'
import { shopItemSearchLabel } from '@shared/shopSearch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

interface Props {
  item: ItemMeta
  items: Record<string, ItemMeta>
  itemRecipes: Record<string, ItemRecipe>
  onInspect: (id: string) => void
  onBack: () => void
}

export function CommandItemDetail({ item, items, itemRecipes, onInspect, onBack }: Props) {
  const [copyStatus, setCopyStatus] = useState('')
  const recipe = itemRecipes[item.id]
  const components = (recipe?.from ?? []).flatMap((id) => (items[id] ? [items[id]] : []))
  const upgrades = Object.entries(itemRecipes)
    .flatMap(([id, candidate]) =>
      candidate.from.includes(item.id) && items[id] ? [items[id]] : []
    )
    .sort((left, right) => right.totalGold - left.totalGold)
  const itemChip = (component: ItemMeta, index: number) => (
    <button
      key={component.id + '-' + index}
      type="button"
      aria-label={'查看装备：' + component.name}
      onClick={() => onInspect(component.id)}
      className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1.5 text-xs hover:border-primary cursor-pointer"
    >
      {component.iconUrl && <img src={component.iconUrl} alt="" className="size-5 rounded" />}
      {component.name}
      <span className="text-muted-foreground">{component.totalGold} 金</span>
    </button>
  )

  return (
    <section aria-label="装备详情" className="p-3 space-y-4">
      <Button size="sm" variant="ghost" onClick={onBack}>
        ← 返回搜索列表
      </Button>
      <div className="flex items-start gap-3">
        {item.iconUrl && (
          <img src={item.iconUrl} alt="" className="size-14 rounded-lg border border-primary/40" />
        )}
        <div className="flex-1 space-y-1">
          <h2 className="text-base font-bold">{item.name}</h2>
          <Badge variant="outline">
            {item.category === 'complete_equipment' ? '成装' : '小件'}
          </Badge>
          <p className="text-xs text-primary">
            总价 {recipe?.totalGold ?? item.totalGold} 金 · 合成费{' '}
            {recipe ? recipe.baseGold + ' 金' : '暂无配方'}
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            window.hexbuddy.recordUiTelemetry?.('shopCopy')
            void window.hexbuddy
              .copyText(item.name)
              .then(() => setCopyStatus('已复制名称'))
              .catch(() => setCopyStatus('复制失败，请重试'))
          }}
        >
          复制名称
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        商店拼音速搜码：<span className="text-accent">{shopItemSearchLabel(item.name)}</span>
      </p>
      {copyStatus && (
        <p role="status" className="text-xs text-accent">
          {copyStatus}
        </p>
      )}
      <p className="whitespace-pre-line text-xs leading-relaxed text-[#c8c1b2]">
        {item.fullDesc || item.brief}
      </p>
      {components.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold">合成小件</h3>
          <div className="flex flex-wrap gap-2">{components.map(itemChip)}</div>
        </div>
      )}
      {upgrades.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold">可合成上位装备</h3>
          <div className="flex flex-wrap gap-2">{upgrades.map(itemChip)}</div>
        </div>
      )}
    </section>
  )
}
