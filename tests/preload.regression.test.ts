import { describe, expect, it, vi } from 'vitest'
import type { HexBuddyApi } from '../src/preload/index'

const mocks = vi.hoisted(() => ({ expose: vi.fn(), invoke: vi.fn() }))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.expose },
  ipcRenderer: { invoke: mocks.invoke },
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
})
