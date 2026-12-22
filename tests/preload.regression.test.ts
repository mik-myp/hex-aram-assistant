import { describe, expect, it, vi } from 'vitest'
import type { HexBuddyApi } from '../src/preload/index'

const mocks = vi.hoisted(() => ({
  expose: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn()
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.expose },
  ipcRenderer: { invoke: mocks.invoke, on: mocks.on, removeListener: mocks.removeListener },
  webFrame: { clearCache: vi.fn() }
}))
describe('renderer API after model removal', () => {
  it('exposes local recommendations and preferences without model request or connection-test methods', async () => {
    await import('../src/preload/index')
    expect(mocks.expose).toHaveBeenCalledOnce()
    const [name, api] = mocks.expose.mock.calls[0] as [string, HexBuddyApi]
    expect(name).toBe('hexbuddy')
    expect(api).not.toHaveProperty('askLlmAdvisor')
    expect(api).not.toHaveProperty('testAiConnection')
    expect(api).not.toHaveProperty('searchAugments')
    for (const removed of [
      'getMatchHistorySummary',
      'clearMatchHistory',
      'onHistoryUpdated',
      'fetchShareAssetDataUrls',
      'copyShareImagePng',
      'saveShareImagePng',
      'getGameDisplayMode',
      'applyLeagueBorderlessMode',
      'onGameDisplayModeUpdated',
      'switchDataset',
      'addManualPickedAugment',
      'replaceLiveAugmentPick',
      'relaunchAsAdmin'
    ]) {
      expect(api).not.toHaveProperty(removed)
    }
    await api.flushCnStats()
    expect(mocks.invoke).toHaveBeenLastCalledWith('cn-stats:flush-now')
    await api.exportDiagnostics()
    expect(mocks.invoke).toHaveBeenLastCalledWith('system:export-diagnostics')
    await api.getTacticalAdvice('22')
    expect(mocks.invoke).toHaveBeenLastCalledWith('game:get-tactical-advice', '22')
    await api.saveSettings({
      shortcutOverlay: 'Ctrl+H',
      shortcutOcr: 'Alt+S',
      shortcutCommand: 'CommandOrControl+K'
    })
    expect(mocks.invoke).toHaveBeenLastCalledWith('settings:save', {
      shortcutOverlay: 'Ctrl+H',
      shortcutOcr: 'Alt+S',
      shortcutCommand: 'CommandOrControl+K'
    })
  })
  it('subscribes to catalog updates and removes exactly its own listener', async () => {
    vi.resetModules()
    await import('../src/preload/index')
    const api = mocks.expose.mock.calls[0][1] as HexBuddyApi
    const changed = vi.fn(),
      dispose = api.onCatalogUpdated(changed)
    expect(mocks.on).toHaveBeenLastCalledWith('data:catalog-updated', expect.any(Function))
    const listener = mocks.on.mock.calls.at(-1)![1] as (...args: unknown[]) => void
    const payload = { meta: { patch: 'fixture' }, heroes: {}, augments: {}, items: {} }
    listener({}, payload)
    expect(changed).toHaveBeenCalledExactlyOnceWith(payload)
    dispose()
    expect(mocks.removeListener).toHaveBeenLastCalledWith('data:catalog-updated', listener)
  })
})
