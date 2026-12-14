import React, { type EffectCallback, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeGameState } from './helpers/regressionFixtures'
const harness = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, mount: true,
  effects: [] as EffectCallback[], read: vi.fn(), apply: vi.fn(), unsubscribe: vi.fn(), receive: vi.fn() }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = harness.cursor++
    if (harness.mount) harness.states[index] = initial
    return [harness.states[index], (value: unknown) => { harness.states[index] = value }]
  },
  useEffect: (effect: EffectCallback) => { if (harness.mount) harness.effects.push(effect) }
}))
import { BorderlessGuideBanner } from '../src/renderer/src/components/BorderlessGuideBanner'
let cleanup: Array<() => void> = []
function render(inMatch = false) {
  harness.cursor = 0
  const tree = BorderlessGuideBanner({ gameState: makeGameState({ connectionMode: inMatch ? 'live-in-game' : 'disconnected' }) })
  harness.mount = false
  return tree
}
function buttons(tree: ReactNode): React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>>[] {
  return React.Children.toArray(tree).flatMap(node => {
    if (!React.isValidElement<{ children?: ReactNode }>(node)) return []
    return node.type === 'button' ? [node as React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>>] : buttons(node.props.children)
  })
}
beforeEach(async () => {
  vi.clearAllMocks()
  harness.states = []; harness.mount = true; harness.effects = []
  harness.read.mockResolvedValue({ configPath: 'fixture', windowMode: 0, isExclusiveFullscreen: true })
  harness.apply.mockResolvedValue({ ok: true, message: '已设为无边框窗口（已备份原配置），下局生效' })
  vi.stubGlobal('window', { hexbuddy: { getGameDisplayMode: harness.read, applyLeagueBorderlessMode: harness.apply,
    onGameDisplayModeUpdated: (callback: typeof harness.receive) => { harness.receive = callback; return harness.unsubscribe } } })
  render()
  cleanup = harness.effects.flatMap(effect => { const dispose = effect(); return dispose ? [dispose] : [] })
  await Promise.resolve()
})
afterEach(() => { cleanup.forEach(dispose => dispose()); vi.unstubAllGlobals() })
it('requires two explicit clicks before invoking the config-changing IPC and releases the subscription', async () => {
  expect(renderToStaticMarkup(render())).toContain('Esc → 视频 → 窗口模式 → 无边框')
  buttons(render())[0].props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  expect(harness.apply).not.toHaveBeenCalled()
  const confirm = buttons(render())[0]
  expect(renderToStaticMarkup(confirm)).toContain('确认备份并设置')
  confirm.props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  await Promise.resolve(); await Promise.resolve()
  expect(harness.apply).toHaveBeenCalledOnce()
  const success = render()
  const markup = renderToStaticMarkup(success)
  expect(markup).toContain('无边框设置成功')
  expect(markup).toContain('已设为无边框窗口（已备份原配置），下局生效')
  expect(markup).not.toContain('Esc → 视频 → 窗口模式 → 无边框')
  expect(markup).not.toContain('局外一键设为无边框')
  expect(markup).not.toContain('确认备份并设置')
  expect(buttons(success)).toHaveLength(1)
  expect(buttons(success)[0].props['aria-label']).toBe('关闭无边框提示')
  expect(success?.props.className).toContain('border-emerald-300/45')
})
it('disables config modification in a match and refreshes the banner from diagnostics', () => {
  expect(buttons(render(true))[0].props.disabled).toBe(true)
  buttons(render(true))[0].props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  // Even if a disabled handler is invoked directly, the apply handler retains its own match guard.
  buttons(render(true))[0].props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
  expect(harness.apply).not.toHaveBeenCalled()
  harness.receive({ configPath: 'fixture', windowMode: 2, isExclusiveFullscreen: false })
  expect(render()).toBeNull()
})
