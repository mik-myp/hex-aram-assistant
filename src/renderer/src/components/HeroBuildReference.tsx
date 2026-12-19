import React from 'react'
import type { AugmentMeta, HeroDetailGuide, ItemMeta } from '@shared/types'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'
import { HeroArchetypeStrip } from './HeroArchetypeStrip'
import { HeroPivotBuilds } from './HeroPivotBuilds'

interface Props {
  guide: HeroDetailGuide
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
}

export function HeroBuildReference({ guide, augments, items }: Props) {
  const hasArchetypes = guide.archetypes.length > 0
  const pivotCount = guide.augmentPivotBuilds.filter(pivot => augments[pivot.augmentId] && pivot.items.length > 0).length
  if (!hasArchetypes && !pivotCount) return null
  return <Tabs defaultValue={hasArchetypes ? 'archetypes' : 'pivots'}
    className="max-h-[40%] shrink-0 overflow-y-auto border-b border-primary/20 bg-[#0B111E]/60 px-4 py-3">
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <TabsList aria-label="流派与变阵参考">
        {hasArchetypes && <TabsTrigger value="archetypes">流派参考 <span className="opacity-65">{guide.archetypes.length}</span></TabsTrigger>}
        {pivotCount > 0 && <TabsTrigger value="pivots">特定海克斯变阵首件 <span className="opacity-65">{pivotCount}</span></TabsTrigger>}
      </TabsList>
      <span className="text-[11px] text-muted-foreground">一次看一条路线，不用翻长列表</span>
    </div>
    {hasArchetypes && <TabsContent value="archetypes"><HeroArchetypeStrip archetypes={guide.archetypes} augments={augments} items={items} /></TabsContent>}
    {pivotCount > 0 && <TabsContent value="pivots"><HeroPivotBuilds pivots={guide.augmentPivotBuilds} augments={augments} items={items} /></TabsContent>}
  </Tabs>
}
