import React, { type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HudFountainItemStrip } from '../src/renderer/src/features/hud/components/HudFountainItemStrip'
import { HudFountainRoadmap } from '../src/renderer/src/features/hud/components/HudFountainRoadmap'
import type { DynamicBuildStep, TacticalAdvice } from '../src/shared/types'
import { readSeedBundle } from './helpers/regressionFixtures'
import { findTreeElement, treeElements, treeText } from './helpers/reactTreeUtils'

const seed = readSeedBundle()
const step = (itemId: string, owned = false): DynamicBuildStep => ({
  itemId,
  owned,
  affordableNow: false,
  goldRemaining: 1000,
  sourceTag: '常规核心',
  reason: '当前路线大件'
})

function advice(): TacticalAdvice {
  return {
    route: {
      id: 'crit',
      style: 'AD_CRIT',
      tempo: 'attacks',
      title: '暴击路线',
      source: 'hero-default',
      evidence: [],
      warning: null,
      itemIds: ['3031'],
      bootId: '',
      playstyleTip: '持续输出'
    },
    shopping: { status: 'planning', reason: '泉水预览' },
    headline: '继续发育',
    threatRadar: {
      enemyApRatio: 0.4,
      enemyAdRatio: 0.6,
      enemyTankCount: 0,
      enemyHealThreat: 0,
      enemyDiveThreat: 0,
      fedBossHeroId: null,
      fedBossKills: 0,
      allyDamageWarning: null
    },
    recommendedShoe: { itemId: '3006', owned: true, reason: '鞋子已购' },
    immediateNextItem: null,
    dynamicBuildPlan: [step('3031', true), step('3033'), step('3157'), step('4645'), step('6653')],
    situationalCandidates: [],
    counterItemIds: [],
    nextAugmentFocus: '',
    playstyleTips: []
  }
}

describe('Tier 1 fountain next completed-item presentation', () => {
  it('shows the fallback target icon and Chinese name before the remaining compact route', () => {
    const tree = HudFountainItemStrip({ advice: advice(), items: seed.items }) as ReactNode
    const target = findTreeElement(
      tree,
      (node) => node.props['data-hud-role'] === 'fountain-next-item'
    )
    expect(treeText(target)).toBe('下件：' + seed.items['3033'].name)
    expect(treeElements(target).find((node) => node.type === 'img')?.props.src).toBe(
      seed.items['3033'].iconUrl
    )
    expect(target.props.className).toContain('border-[#5CF2E5]')
    const images = treeElements(tree).filter((node) => node.type === 'img')
    expect(images).toHaveLength(6)
    expect(images[0].props.alt).toBe(seed.items['3033'].name)
    const owned = findTreeElement(tree, (node) => node.props['data-item-id'] === '3031')
    expect(owned.props.className).toContain('opacity-45')
    expect(treeText(owned)).toContain('✓')
    expect(treeText(tree)).not.toMatch(/推荐小件|搜索码|金币够/)
  })

  it('prioritizes immediateNextItem, even when it lies outside the usual route', () => {
    const view = advice()
    view.immediateNextItem = step('3089')
    const tree = HudFountainItemStrip({ advice: view, items: seed.items }) as ReactNode
    const target = findTreeElement(
      tree,
      (node) => node.props['data-hud-role'] === 'fountain-next-item'
    )
    expect(treeText(target)).toContain(seed.items['3089'].name)
    expect(
      treeElements(tree).filter(
        (node) => node.type === 'img' && node.props.src === seed.items['3089'].iconUrl
      )
    ).toHaveLength(1)
    expect(treeElements(tree).filter((node) => node.type === 'img')).toHaveLength(6)
  })

  it('resolves all-owned and missing-item data without a broken target or lost route icons', () => {
    const view = advice()
    view.dynamicBuildPlan = view.dynamicBuildPlan.map((row) => ({ ...row, owned: true }))
    const complete = HudFountainItemStrip({ advice: view, items: seed.items }) as ReactNode
    expect(
      treeElements(complete).some((node) => node.props['data-hud-role'] === 'fountain-next-item')
    ).toBe(false)
    expect(treeElements(complete).filter((node) => node.type === 'img')).toHaveLength(6)
    view.immediateNextItem = step('unknown')
    expect(() => HudFountainItemStrip({ advice: view, items: seed.items })).not.toThrow()
    const missing = HudFountainItemStrip({ advice: view, items: seed.items }) as ReactNode
    expect(
      treeElements(missing).some((node) => node.props['data-hud-role'] === 'fountain-next-item')
    ).toBe(false)
  })

  it('keeps the roadmap compact and omits the picked-augment controls', () => {
    const markup = renderToStaticMarkup(
      <HudFountainRoadmap
        advice={advice()}
        items={seed.items}
        opacityMode="glass"
        maxHeight={160}
        enterInteractive={() => {}}
        leaveInteractive={() => {}}
      />
    )
    expect(markup).toContain('下件：')
    expect(markup).toContain(seed.items['3033'].name)
    expect(markup).toContain('max-height:160px')
    expect(markup).not.toContain('picked-augment')
    expect(markup).not.toContain('刚选了哪张')
  })
})
