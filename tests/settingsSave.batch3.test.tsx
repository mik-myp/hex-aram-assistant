import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import { ReactHookHarness } from './helpers/reactHookHarness'

type Workspace = ReturnType<typeof import('../src/renderer/src/hooks/useWorkspaceBootstrap').useWorkspaceBootstrap>
const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness, workspace: null as unknown as Workspace,
  save: vi.fn(), setPrefs: vi.fn(), notice: vi.fn(), reset: vi.fn(), status: vi.fn(), clear: vi.fn() }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps) }))
vi.mock('../src/renderer/src/hooks/useWorkspaceBootstrap', () => ({ useWorkspaceBootstrap: () => mocks.workspace }))
import { App } from '../src/renderer/src/App'
import { SimulatorBar } from '../src/renderer/src/components/SimulatorBar'
import { SettingsCenter, type SettingsCenterProps } from '../src/renderer/src/features/settings/SettingsCenter'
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
function nodes(tree: ReactNode): React.ReactElement<{ children?: ReactNode }>[] {
  return React.Children.toArray(tree).flatMap(node => React.isValidElement<{ children?: ReactNode }>(node)
    ? [node, ...nodes(node.props.children)] : [])
}
function byType<P>(tree: ReactNode, type: React.ElementType): React.ReactElement<P> {
  const node = nodes(tree).find(node => node.type === type)
  if (!node) throw new Error('Expected component was not rendered')
  return node as React.ReactElement<P>
}
function text(tree: ReactNode): string {
  return React.Children.toArray(tree).map(node => React.isValidElement<{ children?: ReactNode }>(node)
    ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '').join('')
}
function button(tree: ReactNode, label: string): React.ReactElement<React.ComponentProps<typeof Button>> {
  const node = nodes(tree).find(node => node.type === Button && text(node.props.children) === label)
  if (!node) throw new Error(`Expected button: ${label}`)
  return node as React.ReactElement<React.ComponentProps<typeof Button>>
}
function appSettings(): SettingsCenterProps {
  const harness = newHarness()
  const root = App({}) as React.ReactElement
  const main = root.type as React.FC
  const render = (): ReactNode => main({}) as ReactNode
  const initial = harness.render(render)
  byType<React.ComponentProps<typeof SimulatorBar>>(initial, SimulatorBar).props.onChangeMainView('settings')
  return byType<SettingsCenterProps>(harness.render(render), SettingsCenter).props
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.save.mockResolvedValue(DEFAULT_USER_PREFERENCES)
  mocks.status.mockResolvedValue({ totalContributedMatches: 0, canFlush: true })
  mocks.clear.mockResolvedValue({ totalContributedMatches: 0, canFlush: false })
  mocks.workspace = { meta: seed.meta, gameState: makeGameState(), settings: DEFAULT_APP_SETTINGS, prefs: DEFAULT_USER_PREFERENCES,
    heroes: {}, augments: {}, items: {}, shortcutStatus: null, updateState: null, selectedHeroId: null, heroGuide: null,
    syncing: false, toast: null, setPrefs: mocks.setPrefs, setSettings: vi.fn(), setShortcutStatus: vi.fn(),
    showNotice: mocks.notice, handleSyncNow: vi.fn(), handleSwitchDataset: vi.fn(), handleCacheCleared: vi.fn() } as unknown as Workspace
  vi.stubGlobal('window', { location: { hash: '' }, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    hexbuddy: { savePrefs: mocks.save, resetAllToDefaults: mocks.reset, getDiagnostics: vi.fn().mockResolvedValue(null),
      getCacheStats: vi.fn().mockResolvedValue(null), getCnStatsStatus: mocks.status, clearCnStatsContribution: mocks.clear } })
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null })
  vi.stubGlobal('navigator', { userAgent: 'Windows' })
})
afterEach(() => {
  harnesses.splice(0).forEach(harness => harness.unmount())
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals()
})

it('propagates an IPC save rejection as false and never flashes the saved indicator', async () => {
  mocks.save.mockRejectedValueOnce(new Error('无法创建 Windows 开机自启计划任务'))
  const props = appSettings()
  const harness = newHarness()
  const render = (): ReactNode => SettingsCenter(props) as ReactNode
  const section = byType<React.ComponentProps<typeof GeneralSection>>(harness.render(render), GeneralSection)
  await expect(section.props.onPatchPref({ launchAtLogin: true })).resolves.toBe(false)
  expect(mocks.setPrefs).not.toHaveBeenCalled()
  expect(mocks.notice).toHaveBeenCalledWith(expect.stringContaining('计划任务'))
  expect(text(harness.render(render))).not.toContain('✓ 已自动保存')
})

it('flashes only after success and clears an earlier success flash when a later save fails', async () => {
  const props = appSettings()
  const harness = newHarness()
  const render = (): ReactNode => SettingsCenter(props) as ReactNode
  const patch = byType<React.ComponentProps<typeof GeneralSection>>(harness.render(render), GeneralSection).props.onPatchPref
  await expect(patch({ hudScale: 1.2 })).resolves.toBe(true)
  expect(mocks.setPrefs).toHaveBeenCalledWith(DEFAULT_USER_PREFERENCES)
  expect(text(harness.render(render))).toContain('✓ 已自动保存')
  mocks.save.mockRejectedValueOnce(new Error('disk full'))
  await expect(patch({ hudScale: 1.3 })).resolves.toBe(false)
  expect(text(harness.render(render))).not.toContain('✓ 已自动保存')
})

it('passes the partial-reset message from IPC through App and GeneralSection to the user', async () => {
  const message = '其余配置已生效，但开机自启项更新失败，请以管理员身份单独调整'
  mocks.reset.mockResolvedValue({ message, settings: DEFAULT_APP_SETTINGS, prefs: DEFAULT_USER_PREFERENCES, shortcutStatus: {} })
  const props = appSettings()
  const harness = newHarness()
  const tree = harness.render(() => GeneralSection({ prefs: props.prefs, diag: null, onPatchPref: props.onUpdatePrefs,
    onResetAll: props.onResetAll, onImportedConfig: props.onImportedConfig, onNotify: props.onNotify }) as ReactNode)
  await button(tree, '确认重置').props.onClick?.(clickEvent)
  expect(mocks.notice).toHaveBeenCalledWith(message)
  expect(mocks.notice).not.toHaveBeenCalledWith('已恢复全部默认设置')
})

it.each(['false', 'rejection', 'success'])('stops privacy cleanup unless saving the opt-out succeeds (%s)', async outcome => {
  const patch = vi.fn().mockResolvedValue(outcome === 'success')
  if (outcome === 'rejection') patch.mockRejectedValueOnce(new Error('disk full'))
  const harness = newHarness()
  const render = (): ReactNode => CnStatsPrivacySection({ prefs: DEFAULT_USER_PREFERENCES,
    onPatchPref: patch, onNotify: mocks.notice }) as ReactNode
  const initial = await harness.flush(render)
  expect(mocks.status).toHaveBeenCalledOnce()
  button(initial, '关闭贡献并清理本地记录').props.onClick?.(clickEvent)
  const result = await harness.flush(render)
  expect(patch).toHaveBeenCalledWith({ enableCnStatsContribution: false })
  if (outcome === 'success') {
    expect(mocks.clear).toHaveBeenCalledOnce()
    expect(patch.mock.invocationCallOrder[0]).toBeLessThan(mocks.clear.mock.invocationCallOrder[0])
    expect(mocks.status).toHaveBeenCalledTimes(2)
  } else {
    expect(mocks.clear).not.toHaveBeenCalled()
    expect(mocks.status).toHaveBeenCalledOnce()
    expect(mocks.notice).toHaveBeenCalledWith('国服统计设置保存失败，请重试')
  }
  expect(button(result, '关闭贡献并清理本地记录').props.disabled).toBe(false)
})

it('does not refresh privacy status after a switch save fails', async () => {
  const harness = newHarness()
  const patch = vi.fn().mockResolvedValue(false)
  const render = (): ReactNode => CnStatsPrivacySection({ prefs: DEFAULT_USER_PREFERENCES,
    onPatchPref: patch, onNotify: mocks.notice }) as ReactNode
  const initial = await harness.flush(render)
  byType<React.ComponentProps<typeof Switch>>(initial, Switch).props.onCheckedChange?.(false, {} as never)
  await harness.flush(render)
  expect(patch).toHaveBeenCalledWith({ enableCnStatsOverlay: false })
  expect(mocks.status).toHaveBeenCalledOnce()
})
