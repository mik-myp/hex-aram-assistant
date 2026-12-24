import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { readSeedBundle } from './helpers/regressionFixtures'
import type { ItemMeta, SettingsSectionId } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness, copy: vi.fn() }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { CommandPalette } from '../src/renderer/src/components/CommandPalette'
import { CommandItemDetail } from '../src/renderer/src/components/CommandItemDetail'
import { Dialog, DialogContent } from '../src/renderer/src/components/ui/dialog'
import { Button } from '../src/renderer/src/components/ui/button'
import { Input } from '../src/renderer/src/components/ui/input'

type DialogKeyEvent = Parameters<
  NonNullable<React.ComponentProps<typeof DialogContent>['onKeyDownCapture']>
>[0]
type DialogChangeDetails = Parameters<
  NonNullable<React.ComponentProps<typeof Dialog>['onOpenChange']>
>[1]
const seed = readSeedBundle()
const harnesses: ReactHookHarness[] = []
type Props = React.ComponentProps<typeof CommandPalette>
type TreeNode = React.ReactElement<{
  children?: ReactNode
  'data-command-kind'?: string
  'aria-label'?: string
}>
function nodes(tree: ReactNode): TreeNode[] {
  return React.Children.toArray(tree).flatMap((node) =>
    React.isValidElement<TreeNode['props']>(node) ? [node, ...nodes(node.props.children)] : []
  )
}
function text(tree: ReactNode): string {
  return React.Children.toArray(tree)
    .map((node) =>
      React.isValidElement<{ children?: ReactNode }>(node)
        ? text(node.props.children)
        : typeof node === 'string' || typeof node === 'number'
          ? String(node)
          : ''
    )
    .join('')
}
function byType<Props>(tree: ReactNode, type: React.ElementType): React.ReactElement<Props> {
  const found = nodes(tree).find((node) => node.type === type)
  if (!found) throw new Error('Expected component was not rendered')
  return found as React.ReactElement<Props>
}
function button(
  tree: ReactNode,
  label: string
): React.ReactElement<React.ComponentProps<'button'>> {
  const found = nodes(tree).find(
    (node) =>
      (node.type === 'button' || node.type === Button) &&
      (text(node.props.children) === label || node.props['aria-label'] === label)
  )
  if (!found) throw new Error('Missing button: ' + label)
  return found as React.ReactElement<React.ComponentProps<'button'>>
}
function harness() {
  const next = new ReactHookHarness()
  harnesses.push(next)
  return next
}
function palette(overrides: Partial<Props> = {}) {
  const hooks = harness()
  const props: Props = {
    open: true,
    onOpenChange: vi.fn(),
    heroes: {},
    augments: {},
    items: seed.items,
    itemRecipes: seed.itemRecipes,
    onSelectHero: vi.fn(),
    onSelectAugment: vi.fn(),
    onSelectSetting: vi.fn(),
    ...overrides
  }
  const render = (): ReactNode => {
    mocks.hooks = hooks
    return hooks.render(() => CommandPalette(props) as ReactNode)
  }
  const input = () => byType<React.ComponentProps<'input'>>(render(), Input)
  const search = (query: string) => {
    input().props.onChange?.({
      target: { value: query }
    } as unknown as React.ChangeEvent<HTMLInputElement>)
    return render()
  }
  const rows = () => nodes(render()).filter((node) => node.props['data-command-kind'] === 'item')
  const detail = () => {
    const node = byType<React.ComponentProps<typeof CommandItemDetail>>(render(), CommandItemDetail)
    const detailHooks = harness()
    mocks.hooks = detailHooks
    return detailHooks.render(() => CommandItemDetail(node.props))
  }
  const enter = () =>
    input().props.onKeyDown?.({
      key: 'Enter',
      preventDefault: vi.fn()
    } as unknown as React.KeyboardEvent<HTMLInputElement>)
  return { props, render, search, rows, detail, enter }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.copy.mockResolvedValue(undefined)
  vi.stubGlobal('window', { hexbuddy: { copyText: mocks.copy } })
})
afterEach(() => {
  harnesses.splice(0).forEach((hooks) => hooks.unmount())
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('v1.0.6 equipment command palette', () => {
  it.each(['无尽之刃', 'wujinzhiren', 'wjzr'])('finds the equipment catalog by %s', (query) => {
    const view = palette()
    view.search(query)
    expect(view.rows().map((row) => text(row.props.children))).toContainEqual(
      expect.stringContaining('无尽之刃')
    )
    expect(text(view.render())).toContain('装备详情')
    expect(view.rows()).toHaveLength(1)
  })

  it('ranks direct names and pinyin before descriptions, then completed items and descending price', () => {
    const template = seed.items['3031']
    const definitions = [
      { id: 'component', name: '烈焰小件', category: 'basic', totalGold: 6000 },
      {
        id: 'description',
        name: '冰霜护甲',
        category: 'complete_equipment',
        totalGold: 9000,
        fullDesc: '附带烈焰效果 lieyan ly'
      },
      { id: 'cheap', name: '烈焰披风', category: 'complete_equipment', totalGold: 2500 },
      { id: 'expensive', name: '烈焰巨刃', category: 'complete_equipment', totalGold: 3500 }
    ]
    const items: Record<string, ItemMeta> = Object.fromEntries(
      definitions.map((definition) => [
        definition.id,
        { ...template, brief: '', fullDesc: '', ...definition }
      ])
    )
    const view = palette({ items })
    for (const query of ['烈焰', 'lieyan', 'ly']) {
      view.search(query)
      expect(view.rows().map((row) => text(row.props.children))).toEqual(
        ['烈焰巨刃', '烈焰披风', '烈焰小件', '冰霜护甲'].map((name) =>
          expect.stringContaining(name)
        )
      )
    }
    view.search('附带')
    expect(view.rows().map((row) => text(row.props.children))).toEqual([
      expect.stringContaining('冰霜护甲')
    ])
  })

  it('caps equipment results at eight and all results at twenty in hero, augment, item order', () => {
    const items = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [
        String(index),
        { ...seed.items['3031'], id: String(index), name: '测试装备' + index }
      ])
    )
    const view = palette({ items })
    view.search('测试')
    expect(view.rows()).toHaveLength(8)
    const hero = Object.values(seed.heroes)[0]
    const augment = Object.values(seed.augments)[0]
    view.props.heroes = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [
        String(index),
        { ...hero, id: String(index), name: '测试英雄' + index }
      ])
    )
    view.props.augments = Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [
        String(index),
        { ...augment, id: String(index), name: '测试海克斯' + index }
      ])
    )
    const kinds = nodes(view.render()).flatMap((node) => node.props['data-command-kind'] ?? [])
    expect(kinds).toEqual([
      ...Array<string>(8).fill('hero'),
      ...Array<string>(8).fill('augment'),
      ...Array<string>(4).fill('item')
    ])
  })

  it('opens details on Enter and drills through components and upgrades without closing or losing the query', async () => {
    const view = palette()
    view.search('wjzr')
    view.enter()
    expect(view.props.onOpenChange).not.toHaveBeenCalled()
    const detail = view.detail()
    const sword = seed.items['3031']
    const recipe = seed.itemRecipes!['3031']
    expect(text(detail)).toContain('总价 ' + recipe.totalGold + ' 金')
    expect(text(detail)).toContain('合成费 ' + recipe.baseGold + ' 金')
    expect(text(detail)).toContain(sword.fullDesc || sword.brief)
    expect(text(detail)).toContain('wjzr')
    await button(detail, '复制名称').props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
    expect(mocks.copy).toHaveBeenCalledWith('无尽之刃')
    const component = seed.items[recipe.from[0]]
    button(detail, '查看装备：' + component.name).props.onClick?.(
      {} as React.MouseEvent<HTMLButtonElement>
    )
    const componentDetail = view.detail()
    expect(text(componentDetail)).toContain('可合成上位装备')
    button(componentDetail, '查看装备：无尽之刃').props.onClick?.(
      {} as React.MouseEvent<HTMLButtonElement>
    )
    expect(text(view.detail())).toContain('无尽之刃')
    button(view.detail(), '← 返回搜索列表').props.onClick?.(
      {} as React.MouseEvent<HTMLButtonElement>
    )
    expect(byType<React.ComponentProps<'input'>>(view.render(), Input).props.value).toBe('wjzr')
    expect(view.rows()).toHaveLength(1)
  })

  it.each(['Escape', 'Backspace'])(
    'uses %s to return from details while retaining the search',
    (key) => {
      const view = palette()
      view.search('wjzr')
      view.enter()
      const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() }
      byType<React.ComponentProps<typeof DialogContent>>(
        view.render(),
        DialogContent
      ).props.onKeyDownCapture?.(event as unknown as DialogKeyEvent)
      expect(event.preventDefault).toHaveBeenCalledOnce()
      expect(event.stopPropagation).toHaveBeenCalledOnce()
      expect(view.props.onOpenChange).not.toHaveBeenCalled()
      expect(view.rows()).toHaveLength(1)
    }
  )

  it('resets inspected equipment on query edits and opening, and safely handles absent recipes', () => {
    const view = palette({ itemRecipes: undefined })
    view.search('wjzr')
    view.enter()
    expect(text(view.detail())).toContain('暂无配方')
    expect(text(view.detail())).not.toContain('合成小件')
    view.search('暴风之剑')
    expect(view.rows().map((row) => text(row.props.children))).toContainEqual(
      expect.stringContaining('暴风之剑')
    )
    view.enter()
    view.props.open = false
    view.render()
    view.props.open = true
    view.render()
    expect(byType<React.ComponentProps<'input'>>(view.render(), Input).props.value).toBe('')
    expect(nodes(view.render()).some((node) => node.type === CommandItemDetail)).toBe(false)
  })

  it('cancels dialog escape dismissal while returning from equipment details', () => {
    const view = palette()
    view.search('wjzr')
    view.enter()
    const details = { reason: 'escape-key', cancel: vi.fn() }
    byType<React.ComponentProps<typeof Dialog>>(view.render(), Dialog).props.onOpenChange?.(
      false,
      details as unknown as DialogChangeDetails
    )
    expect(details.cancel).toHaveBeenCalledOnce()
    expect(view.props.onOpenChange).not.toHaveBeenCalled()
    expect(view.rows()).toHaveLength(1)
    expect(byType<React.ComponentProps<'input'>>(view.render(), Input).props.value).toBe('wjzr')
  })

  it.each<[string, SettingsSectionId]>([
    ['备份', 'general'],
    ['校准', 'hud'],
    ['热键', 'hotkeys'],
    ['缓存', 'data'],
    ['诊断', 'about']
  ])('routes %s to the reorganized %s settings section', (query, section) => {
    const view = palette({ items: {} })
    view.search(query)
    view.enter()
    expect(view.props.onSelectSetting).toHaveBeenCalledWith(section)
    expect(view.props.onOpenChange).toHaveBeenCalledWith(false)
    expect(text(view.render())).not.toContain('OCR 识屏引擎')
  })
})
