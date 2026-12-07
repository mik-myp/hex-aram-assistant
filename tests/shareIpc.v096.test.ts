import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
const mock = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), empty: false,
  copy: vi.fn(), modernCopy: vi.fn(), save: vi.fn(), write: vi.fn(), decode: vi.fn(), clipboard: {} as Record<string, unknown> }))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: Handler) => mock.handlers.set(name, handler) },
  BrowserWindow: { fromWebContents: () => null }, clipboard: mock.clipboard,
  ClipboardItem: class { constructor(public data: Record<string, Blob>) {} },
  dialog: { showSaveDialog: mock.save },
  nativeImage: { createFromBuffer: (buffer: Buffer) => { mock.decode(buffer); return { isEmpty: () => mock.empty, toPNG: () => buffer } } }
}))
vi.mock('node:fs/promises', () => ({ writeFile: mock.write }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
import { ShareAssetProxy, allowedShareAssetUrl } from '../src/main/ipc/shareAssetProxy'
import { decodeSharePng, registerShareIpc, safeShareFileName } from '../src/main/ipc/registerShareIpc'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6j8AAAAASUVORK5CYII=', 'base64')
const dataUrl = `data:image/png;base64,${png.toString('base64')}`
const official = 'https://game.gtimg.cn/icon.png'
function image(body: Uint8Array = png, headers: Record<string, string> = {}) {
  return new Response(new Uint8Array(body), { headers: { 'Content-Type': 'image/png', ...headers } })
}
async function invoke(name: string, ...args: unknown[]) {
  return await mock.handlers.get(name)!({ sender: {} } as IpcMainInvokeEvent, ...args)
}
beforeEach(() => {
  vi.clearAllMocks(); mock.empty = false; mock.handlers.clear()
  mock.clipboard.writeImage = mock.copy; mock.clipboard.write = mock.modernCopy
  registerShareIpc(); mock.write.mockResolvedValue(undefined)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('v0.9.6 share asset SSRF and memory boundary', () => {
  it.each(['game.gtimg.cn', 'raw.communitydragon.org', 'ddragon.leagueoflegends.com'])('allows exact HTTPS host %s and caches data URLs', async host => {
    const fetcher = vi.fn(async () => image()), proxy = new ShareAssetProxy(), url = `https://${host}/icon.png`
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    vi.stubGlobal('fetch', fetcher)
    expect(await proxy.fetchDataUrls([url, url])).toEqual({ [url]: dataUrl })
    expect(await proxy.fetchDataUrls([url])).toEqual({ [url]: dataUrl })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(timeout).toHaveBeenCalledWith(4000)
    expect(fetcher.mock.calls[0]).toHaveLength(2)
    console.log(`SHARE_ALLOW=${host}:PASS`)
  })
  it.each([
    ['http', 'http://game.gtimg.cn/a.png'], ['private IPv4', 'https://127.0.0.1/a.png'],
    ['private LAN', 'https://192.168.1.2/a.png'], ['IPv6 loopback', 'https://[::1]/a.png'],
    ['third party', 'https://example.com/a.png'], ['host suffix', 'https://game.gtimg.cn.evil.com/a.png'],
    ['credentials', 'https://user:secret@game.gtimg.cn/a.png'], ['port', 'https://game.gtimg.cn:8443/a.png'],
    ['data URL', 'data:image/png;base64,abc'], ['fragment', 'https://game.gtimg.cn/a.png#x']
  ])('rejects %s before any request', async (name, url) => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
    expect(allowedShareAssetUrl(url)).toBeNull()
    expect(await new ShareAssetProxy().fetchDataUrls([url])).toEqual({ [url]: null })
    expect(fetcher).not.toHaveBeenCalled()
    console.log(`SHARE_REJECT=${name}:PASS`)
  })
  it('validates each redirect, permits two official hops and rejects a third hop', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/a.png' } }))
    vi.stubGlobal('fetch', fetcher)
    expect(await new ShareAssetProxy().fetchDataUrls([official])).toEqual({ [official]: null })
    expect(fetcher).toHaveBeenCalledTimes(1)
    fetcher.mockReset().mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://raw.communitydragon.org/a.png' } }))
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { Location: 'https://ddragon.leagueoflegends.com/a.png' } }))
      .mockResolvedValueOnce(image())
    expect((await new ShareAssetProxy().fetchDataUrls([official]))[official]).toBe(dataUrl)
    expect(fetcher).toHaveBeenCalledTimes(3)
    fetcher.mockReset().mockImplementation(async () => new Response(null, { status: 302, headers: { Location: '/again.png' } }))
    expect((await new ShareAssetProxy().fetchDataUrls([official]))[official]).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(3)
    console.log('SHARE_REDIRECT=escape:rejected;2hops:allowed;3hops:rejected')
  })
  it.each(['header too large', 'stream too large', 'non-image MIME', 'network timeout', 'empty'])('returns null for %s', async kind => {
    const fetcher = vi.fn(async () => {
      if (kind === 'network timeout') throw new DOMException('timeout', 'TimeoutError')
      return image(kind === 'stream too large' ? new Uint8Array(512 * 1024 + 1) : kind === 'empty' ? new Uint8Array() : png,
        kind === 'header too large' ? { 'Content-Length': '524289' } : kind === 'non-image MIME' ? { 'Content-Type': 'text/html' } : {})
    })
    vi.stubGlobal('fetch', fetcher)
    expect((await new ShareAssetProxy().fetchDataUrls([official]))[official]).toBeNull()
    console.log(`SHARE_REJECT=${kind}:PASS`)
  })
  it('accepts the exact 512KB limit and bounded supported MIME types', async () => {
    for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
      vi.stubGlobal('fetch', vi.fn(async () => image(new Uint8Array(512 * 1024), { 'Content-Type': mime })))
      expect((await new ShareAssetProxy().fetchDataUrls([official]))[official]).toMatch(`data:${mime};base64,`)
    }
  })
  it('rejects batches over 16 unique URLs, validates input and coalesces pending downloads', async () => {
    const fetcher = vi.fn(async () => image()), proxy = new ShareAssetProxy()
    vi.stubGlobal('fetch', fetcher)
    const urls = Array.from({ length: 17 }, (_, i) => `https://game.gtimg.cn/${i}.png`)
    expect(Object.values(await proxy.fetchDataUrls(urls))).toEqual(Array(17).fill(null))
    for (const value of [null, 'url', [null], Array(257).fill(official)]) expect(await proxy.fetchDataUrls(value)).toEqual({})
    expect(fetcher).not.toHaveBeenCalled()
    await Promise.all([proxy.fetchDataUrls([official]), proxy.fetchDataUrls([official])])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('evicts the oldest LRU image at 120 entries and under the 16MB payload budget', async () => {
    const fetcher = vi.fn(async () => image()), proxy = new ShareAssetProxy()
    vi.stubGlobal('fetch', fetcher)
    for (let i = 0; i < 121; i++) await proxy.fetchDataUrls([`${official}?id=${i}`])
    await proxy.fetchDataUrls([`${official}?id=0`])
    expect(fetcher).toHaveBeenCalledTimes(122)
    const big = new ShareAssetProxy()
    fetcher.mockClear().mockImplementation(async () => image(new Uint8Array(512 * 1024)))
    for (let i = 0; i < 13; i++) await big.fetchDataUrls([`${official}?id=${i}`])
    await big.fetchDataUrls([`${official}?id=0`])
    expect(fetcher).toHaveBeenCalledTimes(14)
  })
})

describe('v0.9.6 PNG clipboard and save IPC', () => {
  it('uses Electron 45 ClipboardItem with only image/png, awaits completion and catches write rejection', async () => {
    delete mock.clipboard.writeImage
    mock.modernCopy.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('OS clipboard unavailable'))
    expect(await invoke('share:copy-image-png', dataUrl)).toMatchObject({ ok: true })
    const payload = mock.modernCopy.mock.calls[0][0][0].data as Record<string, Blob>
    expect(Object.keys(payload)).toEqual(['image/png'])
    expect(Buffer.from(await payload['image/png'].arrayBuffer())).toEqual(png)
    expect(await invoke('share:copy-image-png', dataUrl)).toMatchObject({ ok: false })
  })
  it('accepts canonical PNG and copies only a nonempty nativeImage', async () => {
    expect(decodeSharePng(dataUrl)).toEqual(png)
    expect(await invoke('share:copy-image-png', dataUrl)).toMatchObject({ ok: true })
    expect(mock.copy).toHaveBeenCalledTimes(1)
    mock.empty = true
    expect(await invoke('share:copy-image-png', dataUrl)).toMatchObject({ ok: false })
    expect(mock.copy).toHaveBeenCalledTimes(1)
  })
  it.each([null, '', 'data:image/jpeg;base64,AAAA', 'data:image/png;base64,!!!!', 'data:image/png;base64,AAAA',
    dataUrl + '\n', dataUrl.replace('base64,', 'base64, '), dataUrl.slice(0, -1)])('rejects malformed PNG %s', async input => {
    expect(decodeSharePng(input)).toBeNull()
    expect(await invoke('share:copy-image-png', input)).toMatchObject({ ok: false })
    expect(await invoke('share:save-image-png', input, 'a')).toMatchObject({ ok: false })
    expect(mock.copy).not.toHaveBeenCalled(); expect(mock.save).not.toHaveBeenCalled()
  })
  it('accepts exactly 4MB at the byte boundary and rejects one more byte before native decoding', () => {
    const bytes = Buffer.alloc(4 * 1024 * 1024); png.copy(bytes, 0, 0, 8)
    expect(decodeSharePng(`data:image/png;base64,${bytes.toString('base64')}`)?.length).toBe(4 * 1024 * 1024)
    expect(decodeSharePng(`data:image/png;base64,${Buffer.concat([bytes, Buffer.from([0])]).toString('base64')}`)).toBeNull()
  })
  it('cleans traversal, Windows devices and punctuation from suggested filenames', () => {
    expect(safeShareFileName('../../CON.png')).toBe('HexBuddy-海斗战绩.png')
    expect(safeShareFileName('C:\\temp\\战绩:胜利?.png')).toBe('Ctemp战绩胜利.png')
    for (const name of ['NUL', 'COM1', 'LPT9', '', null]) expect(safeShareFileName(name)).toBe('HexBuddy-海斗战绩.png')
    expect(safeShareFileName('a'.repeat(200)).length).toBe(84)
  })
  it('writes only the user-selected path, handles cancel, I/O failure and concurrent save', async () => {
    mock.save.mockResolvedValueOnce({ canceled: true })
    expect(await invoke('share:save-image-png', dataUrl, '../../x')).toMatchObject({ canceled: true, ok: false })
    expect(mock.write).not.toHaveBeenCalled()
    mock.save.mockResolvedValueOnce({ canceled: false, filePath: 'selected.png' })
    expect(await invoke('share:save-image-png', dataUrl, '../../x')).toMatchObject({ ok: true, filePath: 'selected.png' })
    expect(mock.save.mock.calls[0][0].defaultPath).toBe('x.png')
    expect(mock.write).toHaveBeenCalledWith('selected.png', png)
    mock.save.mockResolvedValue({ canceled: false, filePath: 'selected.png' }); mock.write.mockRejectedValueOnce(new Error('disk'))
    expect(await invoke('share:save-image-png', dataUrl, 'x')).toMatchObject({ ok: false })
    let finish: (value: { canceled: boolean }) => void = () => {}
    mock.save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = invoke('share:save-image-png', dataUrl, 'x')
    expect(await invoke('share:save-image-png', dataUrl, 'x')).toMatchObject({ ok: false, message: '请先完成当前保存操作' })
    finish({ canceled: true }); await pending
    console.log('SHARE_PNG=canonical/signature/4MB/nativeImage:PASS;save:sanitized/cancel/selectedPath/IOfailure/lock:PASS')
  })
})
