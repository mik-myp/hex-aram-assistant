/// <reference lib="dom" />
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderMatchShareCardDataUrl } from '../src/renderer/src/features/history/shareCardCanvas'
import { shareAssetUrls, type ShareCardInput } from '../src/renderer/src/features/history/historyPresentation'
import { buildMatchRecap } from '../src/main/ai/matchRecap'
import { fullRecapRecord, legacyRecapRecord } from './helpers/phase2Fixtures'
import { readSeedBundle } from './helpers/regressionFixtures'

const bundle = readSeedBundle()
const png = 'data:image/png;base64,iVBORw0KGgo='
function input(legacy = false): ShareCardInput {
  const record = legacy ? legacyRecapRecord() : fullRecapRecord()
  return { ...bundle, record, recap: buildMatchRecap(record, bundle, record.pickedAugmentIds) }
}
function surface() {
  const context = { scale: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), beginPath: vi.fn(),
    roundRect: vi.fn<CanvasRenderingContext2D['roundRect']>(), fill: vi.fn(), stroke: vi.fn(), save: vi.fn(), clip: vi.fn(), restore: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), drawImage: vi.fn(), fillText: vi.fn<CanvasRenderingContext2D['fillText']>(),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })) }
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => context), toDataURL: vi.fn(() => png) }
  vi.stubGlobal('document', { createElement: vi.fn(() => canvas) })
  return { context, canvas }
}
function decoder(mode: 'ok' | 'error' | 'timeout') {
  const urls: string[] = []
  vi.stubGlobal('Image', class {
    naturalWidth = 16
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(value: string) {
      urls.push(value)
      if (mode !== 'timeout') queueMicrotask(() => mode === 'ok' ? this.onload?.() : this.onerror?.())
    }
  })
  return urls
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('v0.9.6 local share canvas fallback and export', () => {
  it('renders offline badges at a fixed 2x size with six item slots and at most three recap rows', async () => {
    const { context, canvas } = surface(), urls = decoder('error'), value = input()
    expect(await renderMatchShareCardDataUrl(value, {})).toBe(png)
    expect([canvas.width, canvas.height]).toEqual([1920, 1080])
    expect(context.scale).toHaveBeenCalledWith(2, 2)
    expect(canvas.toDataURL).toHaveBeenCalledWith('image/png')
    expect(context.roundRect.mock.calls.filter(call => call[2] === 50)).toHaveLength(6)
    const texts = context.fillText.mock.calls.map(call => call[0])
    expect(texts).toContain(value.heroes[value.record.heroId].name.slice(0, 1))
    expect(texts).toContain(value.recap!.headline)
    expect(texts.some(text => String(text).includes('黄金连招达成'))).toBe(true)
    expect(texts).not.toContain('敌方多回复但全队缺重伤') // Fourth tag belongs in the full recap.
    expect(context.drawImage).not.toHaveBeenCalled()
    expect(urls).toEqual([])
  })
  it('rejects remote and oversized bridge values without starting image decoding', async () => {
    surface(); const urls = decoder('ok'), value = input(), keys = shareAssetUrls(value)
    const assets = Object.fromEntries(keys.map((key, i) => [key, i ? `data:image/png;base64,${'A'.repeat(710_000)}` : 'https://game.gtimg.cn/a.png']))
    expect(await renderMatchShareCardDataUrl(value, assets)).toBe(png)
    expect(urls).toEqual([])
    expect(keys.length).toBeLessThanOrEqual(16)
  })
  it.each(['ok', 'error'] as const)('handles %s local image decoding and never forwards the original remote URLs', async mode => {
    const { context } = surface(), urls = decoder(mode), value = input()
    const assets = Object.fromEntries(shareAssetUrls(value).map(key => [key, png]))
    expect(await renderMatchShareCardDataUrl(value, assets)).toBe(png)
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.every(url => url === png)).toBe(true)
    expect(context.drawImage.mock.calls.length > 0).toBe(mode === 'ok')
  })
  it('limits a stalled decoder to 1500ms and still returns a badge card', async () => {
    vi.useFakeTimers(); const { context } = surface(), urls = decoder('timeout'), value = input()
    const pending = renderMatchShareCardDataUrl(value, Object.fromEntries(shareAssetUrls(value).map(key => [key, png])))
    await vi.advanceTimersByTimeAsync(1500)
    expect(await pending).toBe(png)
    expect(context.drawImage).not.toHaveBeenCalled()
    expect(urls).toContain('')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('recovers from a drawImage exception and handles metadata-free legacy records', async () => {
    const { context } = surface(); decoder('ok'); const value = input(true)
    context.drawImage.mockImplementation(() => { throw new Error('decoder failed') })
    value.heroes = {}; value.augments = {}; value.items = {}
    expect(await renderMatchShareCardDataUrl(value, {})).toBe(png)
    expect(context.fillText.mock.calls.map(call => call[0])).toContain('Patch 未记录')
    const full = input()
    expect(await renderMatchShareCardDataUrl(full, Object.fromEntries(shareAssetUrls(full).map(key => [key, png])))).toBe(png)
    expect(context.drawImage).toHaveBeenCalled()
  })
  it.each(['context', 'export', 'document'])('resolves to a recoverable empty result for unavailable %s', async kind => {
    const { canvas } = surface()
    if (kind === 'context') canvas.getContext.mockReturnValue(null as unknown as ReturnType<typeof canvas.getContext>)
    if (kind === 'export') canvas.toDataURL.mockImplementation(() => { throw new Error('canvas unavailable') })
    if (kind === 'document') vi.stubGlobal('document', undefined)
    expect(await renderMatchShareCardDataUrl(input(), {})).toBe('')
  })
})
