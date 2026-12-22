import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  hooks: null as unknown as ReactHookHarness,
  save: vi.fn(),
  ocr: vi.fn(),
  setSimulator: vi.fn(),
  toggle: vi.fn(),
  reroll: vi.fn()
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { HudSimulatorDock } from '../src/renderer/src/features/hud/components/HudSimulatorDock'
import { HudSimulatorUnderlay } from '../src/renderer/src/features/hud/components/HudSimulatorUnderlay'
import { computeGameAugmentCardBoxes } from '../src/shared/layoutGeometry'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { HudAppearanceSection } from '../src/renderer/src/features/settings/sections/HudAppearanceSection'
import { SimulatorBar } from '../src/renderer/src/components/SimulatorBar'

type Props = React.ComponentProps<typeof HudSimulatorDock>
const seed = readSeedBundle()
const harnesses: ReactHookHarness[] = []
function nodes(tree: ReactNode): React.ReactElement<React.ComponentProps<'button'>>[] {
  return React.Children.toArray(tree).flatMap((node) =>
    React.isValidElement<React.ComponentProps<'button'>>(node)
      ? [node, ...nodes(node.props.children)]
      : []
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
function button(tree: ReactNode, label: string) {
  const found = nodes(tree).find(
    (node) =>
      node.type === 'button' &&
      (text(node.props.children) === label || node.props['aria-label'] === label)
  )
  if (!found) throw new Error('Missing button: ' + label)
  return found
}
function dock(overrides: Partial<Props> = {}) {
  const hooks = new ReactHookHarness()
  harnesses.push(hooks)
  const props: Props = {
    gameState: makeGameState({ connectionMode: 'simulator', simulatorScene: 'champ-select' }),
    heroes: seed.heroes,
    isChampSelect: true,
    hostSize: { w: 3440, h: 1440 },
    simPresetId: 'native',
    setSimPresetId: vi.fn(),
    showWireframe: true,
    setShowWireframe: vi.fn(),
    customScreenshot: null,
    setCustomScreenshot: vi.fn(),
    setOcrBusy: vi.fn(),
    hudScale: 1,
    showSlotRefresh: false,
    setShowSlotRefresh: vi.fn(),
    offsetX: 0,
    offsetY: 0,
    enterInteractive: vi.fn(),
    leaveInteractive: vi.fn(),
    ...overrides
  }
  props.setCustomScreenshot = vi.fn((next) => {
    props.customScreenshot = typeof next === 'function' ? next(props.customScreenshot) : next
  })
  const render = () => {
    mocks.hooks = hooks
    return hooks.render(() => HudSimulatorDock(props) as ReactNode)
  }
  const flush = async () => {
    mocks.hooks = hooks
    return hooks.flush(() => HudSimulatorDock(props) as ReactNode)
  }
  return { props, render, flush }
}
function click(tree: ReactNode, label: string) {
  button(tree, label).props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
}
function importScreenshot(tree: ReactNode) {
  const input = nodes(tree).find((node) => node.type === 'input') as unknown as React.ReactElement<
    React.ComponentProps<'input'>
  >
  input.props.onChange?.({
    target: { files: [{ name: 'game.png' }], value: '' }
  } as unknown as React.ChangeEvent<HTMLInputElement>)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.save.mockResolvedValue(undefined)
  mocks.ocr.mockResolvedValue({ matchedAugmentIds: ['1007'], elapsedMs: 12 })
  vi.stubGlobal('window', {
    hexbuddy: {
      savePrefs: mocks.save,
      recognizeImageOcr: mocks.ocr,
      setSimulator: mocks.setSimulator,
      toggleMiniOverlay: mocks.toggle,
      rerollSimSlot: mocks.reroll
    }
  })
  vi.stubGlobal(
    'FileReader',
    class {
      result = 'data:image/png;base64,aGV4'
      onload: (() => void) | null = null
      readAsDataURL() {
        this.onload?.()
      }
    }
  )
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 3440
      naturalHeight = 1440
      onload: (() => void) | null = null
      set src(_value: string) {
        this.onload?.()
      }
    }
  )
})
afterEach(() => {
  harnesses.splice(0).forEach((hooks) => hooks.unmount())
  vi.unstubAllGlobals()
})

describe('v1.0.6 player HUD calibration', () => {
  it('offers every calibration scene from the titlebar menu without duplicating them in HUD settings', () => {
    vi.stubGlobal('navigator', { userAgent: 'Windows' })
    vi.stubGlobal('window', { hexbuddy: { onWindowMaximizedChanged: vi.fn(() => vi.fn()) } })
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onLaunchSimDemo = vi.fn()
    const hooks = new ReactHookHarness()
    harnesses.push(hooks)
    const renderBar = () => {
      mocks.hooks = hooks
      return hooks.render(
        () =>
          SimulatorBar({
            gameState: makeGameState({ connectionMode: 'disconnected' }),
            commandShortcut: 'Ctrl+K',
            updateState: null,
            mainView: 'heroes',
            onChangeMainView: vi.fn(),
            onOpenCommandPalette: vi.fn(),
            onToggleHud: vi.fn(),
            onLaunchSimDemo,
            onJumpToUpdateSection: vi.fn()
          }) as ReactNode
      )
    }
    const scenarios = [
      ['① 校准：选人替补席贴标', 'champ-select'],
      ['② 校准：局内三选一贴标', 'level-7-pick'],
      ['③ 校准：阵亡泉水出装', 'fountain-buy'],
      ['退出位置校准', 'off']
    ] as const
    for (const [label, scene] of scenarios) {
      const bar = renderBar()
      const trigger = nodes(bar).find((node) => node.props['aria-label'] === 'HUD 位置校准')
      expect(trigger).toBeDefined()
      trigger?.props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
      const openBar = renderBar()
      const action = nodes(openBar).find(
        (node) => node.type === 'button' && text(node.props.children) === label
      )
      expect(action, label).toBeDefined()
      action?.props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
      expect(onLaunchSimDemo).toHaveBeenLastCalledWith(scene)
    }

    const settingsTree = HudAppearanceSection({
      prefs: DEFAULT_USER_PREFERENCES,
      onPatchPref: vi.fn()
    }) as ReactNode
    expect(text(settingsTree)).toContain('原位坐标偏移微调')
    expect(text(settingsTree)).toContain('真实选人或对局中可直接使用标题栏的「开关原位 HUD」')
    expect(text(settingsTree)).not.toContain('退出校准')
    expect(text(settingsTree)).not.toContain('打开 HUD 位置校准台')
  })

  it('keeps advanced controls folded and offers in-place scale, screenshot and completion controls', () => {
    const view = dock()
    const initial = view.render()
    expect(text(initial)).toContain('HUD 位置校准')
    expect(text(initial)).toContain('导入游戏截图校准')
    expect(text(initial)).not.toContain('10 槽满替补压测')
    expect(text(initial)).not.toContain('分辨率模拟预设')
    expect(button(initial, '高级调试').props['aria-expanded']).toBe(false)
    click(initial, '高级调试')
    expect(text(view.render())).toContain('单槽刷新测试按钮: 关')
    expect(text(view.render())).toContain('当前屏幕 (3440×1440)')
    click(view.render(), '完成校准')
    expect(view.props.leaveInteractive).toHaveBeenCalledOnce()
    expect(mocks.setSimulator).toHaveBeenCalledWith('off')
    expect(mocks.toggle).toHaveBeenCalledWith(false)
  })

  it('saves 0.05 scale steps with 0.8 and 1.3 bounds and clamps offset nudges', () => {
    const view = dock()
    click(view.render(), '放大 HUD')
    expect(mocks.save).toHaveBeenLastCalledWith({ hudScale: 1.05 })
    view.props.hudScale = 0.81
    click(view.render(), '缩小 HUD')
    expect(mocks.save).toHaveBeenLastCalledWith({ hudScale: 0.8 })
    view.props.hudScale = 1.29
    click(view.render(), '放大 HUD')
    expect(mocks.save).toHaveBeenLastCalledWith({ hudScale: 1.3 })
    view.props.hudScale = 1.3
    expect(button(view.render(), '放大 HUD').props.disabled).toBe(true)
    view.props.hudScale = 0.8
    expect(button(view.render(), '缩小 HUD').props.disabled).toBe(true)
    view.props.offsetX = 7.8
    click(view.render(), '向右微调')
    expect(mocks.save).toHaveBeenLastCalledWith({ hudOffsetX: 8, hudOffsetY: 0 })
    click(view.render(), '归零')
    expect(mocks.save).toHaveBeenLastCalledWith({ hudOffsetX: 0, hudOffsetY: 0 })
  })

  it('preserves screenshot dimensions and OCR while hiding the wireframe by default', async () => {
    const view = dock()
    importScreenshot(view.render())
    const rendered = await view.flush()
    expect(view.props.setShowWireframe).toHaveBeenCalledWith(false)
    expect(mocks.ocr).toHaveBeenCalledWith('data:image/png;base64,aGV4')
    expect(view.props.customScreenshot).toMatchObject({
      width: 3440,
      height: 1440,
      name: 'game.png',
      ocrSummary: 'OCR 识别命中 1 张海克斯 (12ms)'
    })
    expect(text(rendered)).toContain('清除截图 (3440×1440)')
    click(rendered, '清除截图 (3440×1440)')
    expect(view.props.customScreenshot).toBeNull()
    expect(view.props.setOcrBusy).toHaveBeenLastCalledWith(false)
  })

  it('ignores a delayed OCR completion after the screenshot has been cleared', async () => {
    let finish!: (value: { matchedAugmentIds: string[]; elapsedMs: number }) => void
    mocks.ocr.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const view = dock()
    importScreenshot(view.render())
    click(view.render(), '清除截图 (3440×1440)')
    finish({ matchedAugmentIds: ['1007'], elapsedMs: 20 })
    await view.flush()
    expect(view.props.customScreenshot).toBeNull()
    expect(view.props.setOcrBusy).toHaveBeenLastCalledWith(false)
  })

  it('renders slot refresh controls and the resolution label only when advanced refresh is enabled', () => {
    const candidateIds = ['1007', '1097', '1404']
    const gameState = makeGameState({
      connectionMode: 'simulator',
      candidateAugmentIds: candidateIds,
      cardSlots: candidateIds.map((augmentId, index) => ({
        augmentId,
        slotIndex: index as 0 | 1 | 2,
        totalSlots: 3,
        xRatio: 0.2 + index * 0.3,
        yRatio: 0.4
      }))
    })
    const props: React.ComponentProps<typeof HudSimulatorUnderlay> = {
      viewportW: 1920,
      viewportH: 1080,
      hudUiScale: 1,
      offsetX: 0,
      offsetY: 0,
      isChampSelect: false,
      hasThreePick: true,
      showWireframe: false,
      customScreenshot: null,
      clientEffective: { x: 0, y: 0, width: 1920, height: 1080 },
      cardBoxes: computeGameAugmentCardBoxes(1920, 1080),
      gameState,
      heroes: seed.heroes,
      augments: seed.augments,
      benchList: [],
      enterInteractive: vi.fn(),
      leaveInteractive: vi.fn()
    }
    const quiet = renderToStaticMarkup(<HudSimulatorUnderlay {...props} />)
    expect(quiet).toContain('试试选这张')
    expect(quiet).not.toContain('刷新槽位')
    expect(quiet).not.toContain('模拟客户区')
    const advanced = renderToStaticMarkup(<HudSimulatorUnderlay {...props} showSlotRefresh />)
    expect(advanced).toContain('刷新槽位')
    expect(advanced).toContain('模拟客户区')
    expect(advanced).not.toContain('模拟在游戏内选这张卡')
  })
})
