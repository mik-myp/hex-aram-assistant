import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { ReactHookHarness } from './helpers/reactHookHarness'

type Workspace = ReturnType<
  typeof import('../src/renderer/src/hooks/useWorkspaceBootstrap').useWorkspaceBootstrap
>
const mocks = vi.hoisted(() => ({
  hooks: null as unknown as ReactHookHarness,
  workspace: null as unknown as Workspace,
  save: vi.fn(),
  setPrefs: vi.fn(),
  notice: vi.fn(),
  reset: vi.fn(),
  status: vi.fn(),
  clear: vi.fn(),
  exportDiag: vi.fn(),
  external: vi.fn()
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
vi.mock('../src/renderer/src/hooks/useWorkspaceBootstrap', () => ({
  useWorkspaceBootstrap: () => mocks.workspace
}))
import { renderToStaticMarkup } from 'react-dom/server'
import { MainWorkspace } from '../src/renderer/src/MainWorkspace'
import { SimulatorBar } from '../src/renderer/src/components/SimulatorBar'
import {
  SettingsCenter,
  type SettingsCenterProps
} from '../src/renderer/src/features/settings/SettingsCenter'
import { HudAppearanceSection } from '../src/renderer/src/features/settings/sections/HudAppearanceSection'
import { HotkeysOcrSection } from '../src/renderer/src/features/settings/sections/HotkeysOcrSection'
import { StrategyDataSection } from '../src/renderer/src/features/settings/sections/StrategyDataSection'
import { AboutDiagnosticsSection } from '../src/renderer/src/features/settings/sections/AboutDiagnosticsSection'
import {
  HudAppearancePreview,
  PREVIEW_AUGMENT,
  PREVIEW_CANDIDATE
} from '../src/renderer/src/features/settings/components/HudAppearancePreview'
import { SpatialCardBadge } from '../src/renderer/src/features/hud/components/SpatialCardBadge'
import { GeneralSection } from '../src/renderer/src/features/settings/sections/GeneralSection'
import { CnStatsPrivacySection } from '../src/renderer/src/features/settings/sections/CnStatsPrivacySection'
import { Button } from '../src/renderer/src/components/ui/button'
import { Switch } from '../src/renderer/src/components/ui/switch'

const seed = readSeedBundle()
const clickEvent = {} as Parameters<NonNullable<React.ComponentProps<typeof Button>['onClick']>>[0]
const harnesses: ReactHookHarness[] = []
function newHarness(): ReactHookHarness {
  const harness = new ReactHookHarness()
  harnesses.push(harness)
  mocks.hooks = harness
  return harness
}
function nodes(
  tree: ReactNode
): React.ReactElement<{ children?: ReactNode; className?: string; checked?: boolean }>[] {
  return React.Children.toArray(tree).flatMap((node) =>
    React.isValidElement<{ children?: ReactNode; className?: string; checked?: boolean }>(node)
      ? [node, ...nodes(node.props.children)]
      : []
  )
}
const renderHudAppearance = HudAppearanceSection as unknown as (
  props: React.ComponentProps<typeof HudAppearanceSection>
) => ReactNode
function byType<P>(tree: ReactNode, type: React.ElementType): React.ReactElement<P> {
  const node = nodes(tree).find((node) => node.type === type)
  if (!node) throw new Error('Expected component was not rendered')
  return node as React.ReactElement<P>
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
function button(
  tree: ReactNode,
  label: string
): React.ReactElement<React.ComponentProps<typeof Button>> {
  const node = nodes(tree).find(
    (node) => node.type === Button && text(node.props.children) === label
  )
  if (!node) throw new Error(`Expected button: ${label}`)
  return node as React.ReactElement<React.ComponentProps<typeof Button>>
}
function appSettings(): SettingsCenterProps {
  const harness = newHarness()
  const render = (): ReactNode => MainWorkspace({}) as ReactNode
  const initial = harness.render(render)
  byType<React.ComponentProps<typeof SimulatorBar>>(initial, SimulatorBar).props.onChangeMainView(
    'settings'
  )
  return byType<SettingsCenterProps>(harness.render(render), SettingsCenter).props
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.save.mockResolvedValue(DEFAULT_USER_PREFERENCES)
  mocks.status.mockResolvedValue({ totalContributedMatches: 0, canFlush: true })
  mocks.clear.mockResolvedValue({ totalContributedMatches: 0, canFlush: false })
  mocks.workspace = {
    meta: seed.meta,
    gameState: makeGameState(),
    settings: DEFAULT_APP_SETTINGS,
    prefs: DEFAULT_USER_PREFERENCES,
    heroes: {},
    augments: {},
    items: {},
    shortcutStatus: null,
    updateState: null,
    selectedHeroId: null,
    heroGuide: null,
    syncing: false,
    toast: null,
    setPrefs: mocks.setPrefs,
    setSettings: vi.fn(),
    setShortcutStatus: vi.fn(),
    showNotice: mocks.notice,
    handleSyncNow: vi.fn(),
    handleSwitchDataset: vi.fn(),
    handleCacheCleared: vi.fn()
  } as unknown as Workspace
  vi.stubGlobal('window', {
    location: { hash: '' },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    hexbuddy: {
      savePrefs: mocks.save,
      resetAllToDefaults: mocks.reset,
      getDiagnostics: vi.fn().mockResolvedValue(null),
      getCacheStats: vi.fn().mockResolvedValue(null),
      getCnStatsStatus: mocks.status,
      clearCnStatsContribution: mocks.clear,
      exportDiagnostics: mocks.exportDiag,
      openExternal: mocks.external
    }
  })
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    querySelector: () => null,
    getElementById: () => null
  })
  vi.stubGlobal('navigator', { userAgent: 'Windows' })
})
afterEach(() => {
  harnesses.splice(0).forEach((harness) => harness.unmount())
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('propagates an IPC save rejection as false and never flashes the saved indicator', async () => {
  mocks.save.mockRejectedValueOnce(new Error('无法创建 Windows 开机自启计划任务'))
  const props = appSettings()
  const harness = newHarness()
  const render = (): ReactNode => SettingsCenter(props) as ReactNode
  const section = byType<React.ComponentProps<typeof GeneralSection>>(
    harness.render(render),
    GeneralSection
  )
  await expect(section.props.onPatchPref({ launchAtLogin: true })).resolves.toBe(false)
  expect(mocks.setPrefs).not.toHaveBeenCalled()
  expect(mocks.notice).toHaveBeenCalledWith(expect.stringContaining('计划任务'))
  expect(text(harness.render(render))).not.toContain('✓ 已自动保存')
})

it('flashes only after success and clears an earlier success flash when a later save fails', async () => {
  const props = appSettings()
  const harness = newHarness()
  const render = (): ReactNode => SettingsCenter(props) as ReactNode
  const patch = byType<React.ComponentProps<typeof GeneralSection>>(
    harness.render(render),
    GeneralSection
  ).props.onPatchPref
  await expect(patch({ hudScale: 1.2 })).resolves.toBe(true)
  expect(mocks.setPrefs).toHaveBeenCalledWith(DEFAULT_USER_PREFERENCES)
  expect(text(harness.render(render))).toContain('✓ 已自动保存')
  mocks.save.mockRejectedValueOnce(new Error('disk full'))
  await expect(patch({ hudScale: 1.3 })).resolves.toBe(false)
  expect(text(harness.render(render))).not.toContain('✓ 已自动保存')
})

it('passes the partial-reset message from IPC through App and GeneralSection to the user', async () => {
  const message = '其余配置已生效，但开机自启项更新失败，请以管理员身份单独调整'
  mocks.reset.mockResolvedValue({
    message,
    settings: DEFAULT_APP_SETTINGS,
    prefs: DEFAULT_USER_PREFERENCES,
    shortcutStatus: {}
  })
  const props = appSettings()
  const harness = newHarness()
  const tree = harness.render(
    () =>
      GeneralSection({
        prefs: props.prefs,
        onPatchPref: props.onUpdatePrefs,
        onResetAll: props.onResetAll,
        onImportedConfig: props.onImportedConfig,
        onNotify: props.onNotify
      }) as ReactNode
  )
  await button(tree, '确认重置').props.onClick?.(clickEvent)
  expect(mocks.notice).toHaveBeenCalledWith(message)
  expect(mocks.notice).not.toHaveBeenCalledWith('已恢复全部默认设置')
})

it('scrolls to the keyboard/OCR and diagnostics cards only for explicit readiness actions', () => {
  const props = appSettings()
  const scrollIntoView = vi.fn()
  const focus = vi.fn()
  const getElementById = vi.fn(() => ({ scrollIntoView, focus }))
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    querySelector: () => null,
    getElementById
  })
  const harness = newHarness()
  const render = (): ReactNode =>
    SettingsCenter({ ...props, activeSection: 'hotkeys' }) as ReactNode
  harness.render(render)
  expect(getElementById).not.toHaveBeenCalled()
  harness.render(
    () =>
      SettingsCenter({ ...props, activeSection: 'hotkeys', focusHotkeysOcrRequest: 1 }) as ReactNode
  )
  expect(getElementById).toHaveBeenCalledOnce()
  expect(getElementById).toHaveBeenCalledWith('settings-hotkeys-ocr')
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'smooth' })
  expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })

  harness.render(
    () =>
      SettingsCenter({ ...props, activeSection: 'about', focusHotkeysOcrRequest: 1 }) as ReactNode
  )
  harness.render(
    () =>
      SettingsCenter({ ...props, activeSection: 'hotkeys', focusHotkeysOcrRequest: 1 }) as ReactNode
  )
  expect(scrollIntoView).toHaveBeenCalledOnce()

  harness.unmount()
  const remountedHarness = newHarness()
  remountedHarness.render(
    () =>
      SettingsCenter({ ...props, activeSection: 'hotkeys', focusHotkeysOcrRequest: 1 }) as ReactNode
  )
  expect(scrollIntoView).toHaveBeenCalledOnce()

  remountedHarness.render(
    () =>
      SettingsCenter({ ...props, activeSection: 'hotkeys', focusHotkeysOcrRequest: 2 }) as ReactNode
  )
  expect(scrollIntoView).toHaveBeenCalledTimes(2)
  expect(focus).toHaveBeenCalledTimes(2)

  remountedHarness.render(
    () =>
      SettingsCenter({ ...props, activeSection: 'about', focusDiagnosticsRequest: 1 }) as ReactNode
  )
  expect(getElementById).toHaveBeenLastCalledWith('settings-env-diagnostics')
  expect(scrollIntoView).toHaveBeenCalledTimes(3)
})

it('retains the contribution switch and has no bulk-disable-and-clean control', async () => {
  const patch = vi.fn().mockResolvedValue(true)
  const harness = newHarness()
  const render = (): ReactNode =>
    CnStatsPrivacySection({
      prefs: DEFAULT_USER_PREFERENCES,
      onPatchPref: patch,
      onNotify: mocks.notice
    }) as ReactNode
  const initial = await harness.flush(render)
  expect(mocks.status).toHaveBeenCalledOnce()
  expect(text(initial)).not.toContain('关闭贡献并清理本地记录')
  expect(mocks.clear).not.toHaveBeenCalled()
  const contribution = nodes(initial).find(
    (node) =>
      node.type === Switch &&
      (node.props as React.ComponentProps<typeof Switch>)['aria-label'] ===
        '匿名贡献我的海斗对局统计'
  )
  expect(contribution).toBeDefined()
  ;(
    contribution as React.ReactElement<React.ComponentProps<typeof Switch>>
  ).props.onCheckedChange?.(false, {} as never)
  await harness.flush(render)
  expect(patch).toHaveBeenCalledWith({ enableCnStatsContribution: false })
  expect(mocks.clear).not.toHaveBeenCalled()
})

it('does not refresh privacy status after a switch save fails', async () => {
  const harness = newHarness()
  const patch = vi.fn().mockResolvedValue(false)
  const render = (): ReactNode =>
    CnStatsPrivacySection({
      prefs: DEFAULT_USER_PREFERENCES,
      onPatchPref: patch,
      onNotify: mocks.notice
    }) as ReactNode
  const initial = await harness.flush(render)
  byType<React.ComponentProps<typeof Switch>>(initial, Switch).props.onCheckedChange?.(
    false,
    {} as never
  )
  await harness.flush(render)
  expect(patch).toHaveBeenCalledWith({ enableCnStatsOverlay: false })
  expect(mocks.status).toHaveBeenCalledOnce()
})

it('switches among five focused settings sections with clean functional grouping', async () => {
  const props = { ...appSettings(), onSelectSection: vi.fn() }
  const hooks = newHarness()
  const render = () => {
    mocks.hooks = hooks
    return hooks.render(() => SettingsCenter(props) as ReactNode)
  }
  const general = render()
  const sections = [
    GeneralSection,
    StrategyDataSection,
    CnStatsPrivacySection,
    HudAppearanceSection,
    HotkeysOcrSection,
    AboutDiagnosticsSection
  ]
  expect(
    nodes(general)
      .filter((node) => sections.includes(node.type as typeof GeneralSection))
      .map((node) => node.type)
  ).toEqual([GeneralSection])
  const content = nodes(general).find(
    (node) => node.props.className === 'w-full flex flex-col gap-6'
  )
  expect(content).toBeDefined()
  expect(
    nodes(general).some((node) =>
      /lg:(?:grid-cols|col-start|row-span|sticky)/.test(node.props.className ?? '')
    )
  ).toBe(false)
  const nav = nodes(general).filter(
    (node) => typeof (node.props as Record<string, unknown>)['data-settings-nav'] === 'string'
  ) as React.ReactElement<React.ComponentProps<'button'>>[]
  expect(nav).toHaveLength(6)
  expect(nav.map((node) => text(node.props.children))).toEqual([
    expect.stringContaining('常规与系统'),
    expect.stringContaining('原位 HUD'),
    expect.stringContaining('快捷键与识屏'),
    expect.stringContaining('数据与隐私'),
    expect.stringContaining('实验性交互'),
    expect.stringContaining('诊断与更新')
  ])
  nav[1].props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  expect(props.onSelectSection).toHaveBeenCalledWith('hud')
  nav[2].props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  expect(props.onSelectSection).toHaveBeenCalledWith('hotkeys')
  nav[3].props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  expect(props.onSelectSection).toHaveBeenCalledWith('data')

  props.activeSection = 'hud'
  const hud = render()
  expect(
    nodes(hud)
      .filter((node) => sections.includes(node.type as typeof GeneralSection))
      .map((node) => node.type)
  ).toEqual([HudAppearanceSection])
  const appearance = byType<React.ComponentProps<typeof HudAppearanceSection>>(
    hud,
    HudAppearanceSection
  )
  const appearanceTree = renderHudAppearance(appearance.props)
  expect(text(appearanceTree)).toContain('对线团战自动隐藏 HUD（高刷满帧模式，推荐开启）')
  expect(text(appearanceTree)).not.toContain('录屏/直播隐私隐藏')
  const combatSwitch = nodes(appearanceTree).find(
    (node) =>
      node.type === Switch && node.props.checked === DEFAULT_USER_PREFERENCES.autoHideDuringCombat
  )
  expect(combatSwitch).toBeDefined()
  const onPatchPref = vi.fn()
  const switchTree = renderHudAppearance({ ...appearance.props, onPatchPref })
  const actualCombatSwitch = nodes(switchTree).find(
    (node) =>
      node.type === Switch && node.props.checked === DEFAULT_USER_PREFERENCES.autoHideDuringCombat
  )
  ;(
    actualCombatSwitch as React.ReactElement<React.ComponentProps<typeof Switch>>
  ).props.onCheckedChange?.(false, {} as never)
  expect(onPatchPref).toHaveBeenCalledWith({ autoHideDuringCombat: false })

  props.activeSection = 'hotkeys'
  const hotkeysSection = render()
  expect(
    nodes(hotkeysSection)
      .filter((node) => sections.includes(node.type as typeof GeneralSection))
      .map((node) => node.type)
  ).toEqual([HotkeysOcrSection])
  const hotkeysProps = byType<React.ComponentProps<typeof HotkeysOcrSection>>(
    hotkeysSection,
    HotkeysOcrSection
  ).props
  const hotkeys = HotkeysOcrSection(hotkeysProps) as ReactNode
  expect(text(hotkeys)).toContain('自动识屏')
  expect(text(hotkeys)).not.toContain('OCR 识屏引擎')

  props.activeSection = 'data'
  const dataSection = render()
  expect(
    nodes(dataSection)
      .filter((node) => sections.includes(node.type as typeof GeneralSection))
      .map((node) => node.type)
  ).toEqual([StrategyDataSection, CnStatsPrivacySection])

  props.activeSection = 'about'
  const about = render()
  expect(
    nodes(about)
      .filter((node) => sections.includes(node.type as typeof GeneralSection))
      .map((node) => node.type)
  ).toEqual([AboutDiagnosticsSection])
})

it.each(['compact', 'detailed'] as const)(
  'reuses the real SpatialCardBadge for %s density and every opacity',
  (hudDensity) => {
    for (const overlayOpacity of ['solid', 'glass', 'clear'] as const) {
      const prefs = {
        ...DEFAULT_USER_PREFERENCES,
        hudDensity,
        overlayOpacity,
        hudScale: 1.15,
        hudOffsetX: 3,
        hudOffsetY: -2
      }
      const preview = HudAppearancePreview({ prefs })
      const badge = byType<React.ComponentProps<typeof SpatialCardBadge>>(preview, SpatialCardBadge)
      expect(badge.props).toMatchObject({
        meta: PREVIEW_AUGMENT,
        ev: PREVIEW_CANDIDATE,
        densityMode: hudDensity,
        opacityMode: overlayOpacity
      })
      expect(badge.props.meta).toBe(PREVIEW_AUGMENT)
      expect(badge.props.ev).toBe(PREVIEW_CANDIDATE)
      const markup = renderToStaticMarkup(preview)
      expect(markup).toContain('珠光护手')
      expect(markup).toContain('+2.4%')
      expect(markup).not.toContain('推荐分')
      expect(markup).toContain('translate(9px, -4px) scale(1.15)')
      expect(markup).toContain(
        { solid: 'bg-[#072230]/96', glass: 'bg-[#072230]/86', clear: 'bg-[#05151E]/72' }[
          overlayOpacity
        ]
      )
      if (hudDensity === 'detailed') {
        expect(markup).toContain(PREVIEW_CANDIDATE.situationReasons[0])
        expect(markup).toContain(PREVIEW_CANDIDATE.routePreview!.title)
      } else expect(markup).not.toContain(PREVIEW_CANDIDATE.routePreview!.title)
    }
  }
)

it.each(['top', 'bottom'] as const)('previews the actual %s badge placement', (badgePosition) => {
  const markup = renderToStaticMarkup(
    <HudAppearancePreview prefs={{ ...DEFAULT_USER_PREFERENCES, badgePosition }} />
  )
  const badge = markup.indexOf('珠光护手')
  const card = markup.indexOf('游戏内海克斯卡片区域')
  expect(badgePosition === 'top' ? badge < card : badge > card).toBe(true)
})
