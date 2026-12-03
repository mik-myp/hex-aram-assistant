import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

const clipboard = vi.hoisted(() => ({ readText: vi.fn(), writeText: vi.fn() }))
vi.mock('electron', () => ({ clipboard }))
vi.mock('../src/main/data/syncService', () => ({ DataSyncService: class {} }))
vi.mock('../src/main/updater/updateService', () => ({ AppUpdateService: class {} }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn(), getLogDirPath: vi.fn() }))
import { copyShopItemWithOptionalRestore, runtime } from '../src/main/state/runtimeStore'

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES, restoreClipboardAfterCopy: true }
  clipboard.readText.mockResolvedValue('previous text')
  clipboard.writeText.mockResolvedValue(undefined)
})
afterEach(() => {
  if (runtime.clipboardRestoreTimer) clearTimeout(runtime.clipboardRestoreTimer)
  runtime.clipboardRestoreTimer = null
  vi.useRealTimers()
})

describe('asynchronous native clipboard', () => {
  it('awaits the previous text and restores a string after the timeout', async () => {
    expect(await copyShopItemWithOptionalRestore('心之钢')).toEqual({ restoredAfterSec: 20 })
    clipboard.readText.mockResolvedValue('心之钢')
    await vi.advanceTimersByTimeAsync(19_999)
    expect(clipboard.writeText.mock.calls).toEqual([['心之钢']])
    await vi.advanceTimersByTimeAsync(1)
    expect(clipboard.writeText.mock.calls).toEqual([['心之钢'], ['previous text']])
  })

  it('does not report success or schedule restoration when the write fails', async () => {
    clipboard.writeText.mockRejectedValueOnce(new Error('clipboard unavailable'))
    await expect(copyShopItemWithOptionalRestore('心之钢')).rejects.toThrow('clipboard unavailable')
    expect(runtime.clipboardRestoreTimer).toBeNull()
  })

  it('serializes quick copies so a slow earlier read cannot overwrite the latest copy', async () => {
    let release!: (value: string) => void
    clipboard.readText.mockImplementationOnce(() => new Promise<string>((resolve) => { release = resolve }))
    const first = copyShopItemWithOptionalRestore('心之钢')
    const second = copyShopItemWithOptionalRestore('无终恨意')
    await Promise.resolve()
    expect(clipboard.writeText).not.toHaveBeenCalled()
    release('previous text')
    await Promise.all([first, second])
    expect(clipboard.writeText.mock.calls).toEqual([['心之钢'], ['无终恨意']])
    clipboard.readText.mockResolvedValue('user copied something else')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(clipboard.writeText).toHaveBeenCalledTimes(2)
  })

  it('does not let an in-flight delayed restoration overwrite a newer copy', async () => {
    let text = 'previous text'
    let finishRestore!: () => void
    clipboard.readText.mockImplementation(async () => text)
    clipboard.writeText.mockImplementation(async (next: string) => {
      if (next === 'previous text') await new Promise<void>((done) => { finishRestore = done })
      text = next
    })
    await copyShopItemWithOptionalRestore('心之钢')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(finishRestore).toBeTypeOf('function')
    const nextCopy = copyShopItemWithOptionalRestore('无终恨意')
    await vi.advanceTimersByTimeAsync(0)
    finishRestore()
    await nextCopy
    await vi.advanceTimersByTimeAsync(0)
    expect(text).toBe('无终恨意')
  })

  it('preserves the original user clipboard across back-to-back shop item copies within 20s', async () => {
    let text = 'original user text'
    clipboard.readText.mockImplementation(async () => text)
    clipboard.writeText.mockImplementation(async (next: string) => { text = next })

    await copyShopItemWithOptionalRestore('卢登的伙伴')
    expect(text).toBe('卢登的伙伴')
    await vi.advanceTimersByTimeAsync(3000)

    await copyShopItemWithOptionalRestore('灭世者的死亡之帽')
    expect(text).toBe('灭世者的死亡之帽')
    await vi.advanceTimersByTimeAsync(20_000)

    expect(text).toBe('original user text')
  })
})
