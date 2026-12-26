import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SpatialCardBadge } from '../src/renderer/src/features/hud/components/SpatialCardBadge'
import type { HudDensityMode, SituationalAugmentEval } from '../src/shared/types'
import { findTreeElement, treeElements, treeText } from './helpers/reactTreeUtils'

const PREVIEW_AUGMENT = {
  id: 'preview-jeweled-gauntlet',
  name: '珠光护手',
  rarity: 'gold' as const,
  desc: '你的技能可以暴击。',
  iconUrl: '',
  tags: ['AP', 'crit'],
  pinyinFull: 'zhuguanghushou',
  pinyinInitials: 'zghs'
}
const PREVIEW_CANDIDATE: SituationalAugmentEval = {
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

function badge(
  overrides: Partial<SituationalAugmentEval> = {},
  densityMode: HudDensityMode = 'compact'
) {
  return SpatialCardBadge({
    meta: PREVIEW_AUGMENT,
    ev: { ...PREVIEW_CANDIDATE, ...overrides },
    isBest: true,
    isTrap: false,
    opacityMode: 'glass',
    densityMode
  }) as React.ReactElement
}

describe('Tier 1 compact spatial card badges', () => {
  it.each([
    [0.048, '+4.8%', 'text-[#5CF2E5]'],
    [-0.012, '-1.2%', 'text-rose-300'],
    [0, '+0.0%', 'text-[#94A3B8]']
  ])(
    'formats a hero-relative win-rate delta of %s',
    (deltaFromHero, expectedText, expectedTone) => {
      const tree = badge({
        statistics: { ...PREVIEW_CANDIDATE.statistics!, deltaFromHero }
      })
      const metric = findTreeElement(
        tree,
        (node) => node.props['data-hud-role'] === 'win-rate-delta'
      )
      expect(treeText(metric)).toBe(expectedText)
      expect(metric.props.className).toContain(expectedTone)
      expect(metric.props['aria-label']).toBe(`较英雄基础胜率 ${expectedText}`)
      expect(treeText(tree)).not.toMatch(/推荐分|56\.8分|基准|局势|规则[+-]/)
    }
  )

  it.each([
    { statistics: null },
    { statistics: { ...PREVIEW_CANDIDATE.statistics!, games: 0 } },
    { statistics: { ...PREVIEW_CANDIDATE.statistics!, deltaFromHero: Number.NaN } }
  ])('shows a concise missing-sample status without inventing a delta', (overrides) => {
    const tree = badge(overrides)
    const metric = findTreeElement(tree, (node) => node.props['data-hud-role'] === 'win-rate-delta')
    expect(treeText(metric)).toBe('暂无样本')
    expect(treeText(tree)).not.toMatch(/%|NaN|推荐分/)
  })

  it('shows a dash for an excluded card while retaining the ranking fields in its input', () => {
    const ev = { ...PREVIEW_CANDIDATE, excluded: true }
    const original = structuredClone(ev)
    const tree = badge(ev)
    const metric = findTreeElement(tree, (node) => node.props['data-hud-role'] === 'win-rate-delta')
    expect(treeText(metric)).toBe('—')
    expect(treeText(tree)).toContain('已排除')
    expect(treeText(tree)).not.toContain('首选')
    expect(ev).toEqual(original)
  })

  it('keeps low-sample and reroll labels with one compact feature/action row', () => {
    const tree = badge({
      referenceOnly: true,
      comboName: '技能暴击联动',
      rerollAction: 'reroll',
      actionDirective: '拿后补暗影焰',
      statistics: { ...PREVIEW_CANDIDATE.statistics!, games: 1800, lowSample: true }
    })
    const text = treeText(tree)
    expect(text).toContain('小样本参考')
    expect(text).toContain('建议重随')
    expect(text).toContain('1.8k场·低样本')
    expect(text).toContain(PREVIEW_CANDIDATE.funSignal!.label)
    expect(text).toContain('拿后补暗影焰')
    expect(treeElements(tree).some((node) => node.props['data-hud-role'] === 'card-feature')).toBe(
      true
    )
    expect(treeElements(tree).some((node) => node.props['data-hud-role'] === 'card-detail')).toBe(
      false
    )
    expect(treeElements(tree).filter((node) => node.props.title !== undefined)).toHaveLength(0)
  })

  it('wraps full name, primary tag, action directive and detail row without ellipsis truncation', () => {
    const tree = badge(
      {
        primaryTag: '⚠️ 已有装备互斥，选后可能浪费唯一被动效果',
        actionDirective: '拿后凑齐【灭世者的死亡之帽+中娅沙漏】合成【沃格勒特的巫师帽】',
        situationReasons: ['技能暴击与当前输出路线契合，中后期团战收益显著提升', '第二条理由应省略']
      },
      'detailed'
    )
    const detail = findTreeElement(tree, (node) => node.props['data-hud-role'] === 'card-detail')
    expect(detail.props.className).not.toContain('truncate')
    expect(detail.props.className).toContain('break-words')
    expect(treeText(detail)).toContain('技能暴击与当前输出路线契合，中后期团战收益显著提升')
    expect(treeText(detail)).toContain(PREVIEW_CANDIDATE.routePreview!.title)
    expect(treeText(tree)).not.toMatch(/第二条理由应省略|规则|基准|局势/)
    expect(
      treeElements(tree).filter((node) => node.props['data-hud-role'] === 'card-detail')
    ).toHaveLength(1)
    const markup = renderToStaticMarkup(tree!)
    expect(markup).not.toContain('truncate')
    expect(markup).not.toContain(' title=')
  })
})
