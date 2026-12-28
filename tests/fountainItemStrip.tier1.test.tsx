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

  it('prioritizes unowned items ahead of owned items in late game and shows fountain shopping components in roadmap', () => {
    const view = advice()
    view.dynamicBuildPlan = [
      step('3031', true),
      step('3033', true),
      step('3157', true),
      step('4645', false),
      step('6653', false)
    ]
    const tree = HudFountainItemStrip({ advice: view, items: seed.items }) as ReactNode
    const images = treeElements(tree).filter((node) => node.type === 'img')
    expect(images[0].props.alt).toBe(seed.items['4645'].name)
    expect(images.some((img) => img.props.alt === seed.items['6653'].name)).toBe(true)

    view.fountainShopping = {
      targetItemId: '4645',
      targetFullGold: 3200,
      targetEffectiveCost: 2200,
      targetGoldRemaining: 900,
      canCompleteNow: false,
      freeSlots: 2,
      recommendedComponents: [
        {
          itemId: '1058',
          name: seed.items['1058']?.name ?? '无用大棒',
          cost: 1200,
          combinesOwned: false,
          reason: '优先合成'
        }
      ]
    }
    const markup = renderToStaticMarkup(
      <HudFountainRoadmap
        advice={view}
        items={seed.items}
        opacityMode="glass"
        maxHeight={180}
        enterInteractive={() => {}}
        leaveInteractive={() => {}}
      />
    )
    expect(markup).toContain('fountain-shopping-bar')
    expect(markup).toContain('差 900金')
  })

  it('shows full-build stat anvil prompt and compact picked/pending augment strip in roadmap', () => {
    const view = advice()
    view.dynamicBuildPlan = view.dynamicBuildPlan.map((row) => ({ ...row, owned: true }))
    view.anvilFocus = {
      primary: '攻击速度 / 暴击',
      secondary: '移速',
      reason: '满神装买铁砧',
      highlightInFountain: true
    }
    const augIds = Object.keys(seed.augments).slice(0, 3)
    const markup = renderToStaticMarkup(
      <HudFountainRoadmap
        advice={view}
        items={seed.items}
        augments={seed.augments}
        pickedAugmentIds={[augIds[0]]}
        pendingConfirmation={{
          offerId: 'offer-1',
          milestone: 7,
          candidateIds: [augIds[1], augIds[2]],
          createdAt: 1
        }}
        opacityMode="glass"
        maxHeight={180}
        enterInteractive={() => {}}
        leaveInteractive={() => {}}
      />
    )
    expect(markup).toContain('神装已齐 · 购 750金属性铁砧')
    expect(markup).toContain('fountain-augment-strip')
    expect(markup).toContain(seed.augments[augIds[0]].name)
    expect(markup).toContain(seed.augments[augIds[1]].name)
  })

  it('recognizes Ornn Masterwork items in currentItemIds and warns when all 6 slots are full', () => {
    const view = advice()
    view.immediateNextItem = step('3089')
    view.dynamicBuildPlan = [step('3089'), step('4645'), step('3157')]
    view.fountainShopping = {
      targetItemId: '4645',
      targetFullGold: 3200,
      targetEffectiveCost: 3200,
      targetGoldRemaining: 0,
      canCompleteNow: false,
      freeSlots: 0,
      recommendedComponents: []
    }
    // 7029 is Ornn Masterwork Rabadon's Deathcap (base 3089)
    const markup = renderToStaticMarkup(
      <HudFountainRoadmap
        advice={view}
        items={seed.items}
        currentItemIds={['7029', '1001', '1004', '1006', '1029', '1033']}
        opacityMode="glass"
        maxHeight={180}
        enterInteractive={() => {}}
        leaveInteractive={() => {}}
      />
    )
    expect(markup).toContain(seed.items['4645'].name)
    expect(markup).toContain('装备栏已满，购买前需腾出一格')
    expect(markup).not.toContain('可直接合成')
  })
})
