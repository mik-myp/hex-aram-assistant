import { describe, expect, it, vi } from 'vitest'
import type { HexBuddyApi } from '../src/preload/index'

const mocks = vi.hoisted(() => ({ expose: vi.fn(), invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }))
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
    await api.flushCnStats()
    expect(mocks.invoke).toHaveBeenLastCalledWith('cn-stats:flush-now')
    await api.getTacticalAdvice('22')
    expect(mocks.invoke).toHaveBeenLastCalledWith('game:get-tactical-advice', '22')
    await api.saveSettings({ shortcutOverlay: 'Ctrl+H', shortcutOcr: 'Alt+S', shortcutCommand: 'CommandOrControl+K' })
    expect(mocks.invoke).toHaveBeenLastCalledWith('settings:save', {
      shortcutOverlay: 'Ctrl+H', shortcutOcr: 'Alt+S', shortcutCommand: 'CommandOrControl+K'
    })
  })
  it('subscribes to payload-free history updates and removes exactly its own listener', async () => {
    vi.resetModules()
    await import('../src/preload/index')
    const api = mocks.expose.mock.calls[0][1] as HexBuddyApi
    const changed = vi.fn(), dispose = api.onHistoryUpdated(changed)
    expect(mocks.on).toHaveBeenLastCalledWith('history:updated', expect.any(Function))
    const listener = mocks.on.mock.calls.at(-1)![1] as (...args: unknown[]) => void
    listener({}, { puuid: 'PRIVATE', summonerName: 'PRIVATE' })
    expect(changed).toHaveBeenCalledExactlyOnceWith()
    dispose()
    expect(mocks.removeListener).toHaveBeenLastCalledWith('history:updated', listener)
  })
})
