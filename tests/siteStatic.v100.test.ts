import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const directory = join(import.meta.dirname, '..', 'site')
const html = readFileSync(join(directory, 'index.html'), 'utf8')
const script = readFileSync(join(directory, 'app.js'), 'utf8')
const css = readFileSync(join(directory, 'styles.css'), 'utf8')
const unavailableDownload = '#release-status'
const sha256 = 'ab'.repeat(32)
const manifest = () => ({
  schemaVersion: 1,
  version: '0.9.4',
  tag: 'v0.9.4',
  publishedAt: null,
  assets: ['Setup', 'Portable'].map((kind) => ({
    name: `HexBuddy-${kind}-0.9.4.exe`,
    size: 1024,
    sha256
  }))
})
const summary = () => ({
  schemaVersion: 1,
  patch: '16.23',
  generatedAt: '2026-12-07T00:00:00.000Z',
  matchesCount: 30,
  playerSamples: 300,
  coveredHeroes: 10,
  qualifiedAugmentStages: 40,
  qualifiedAugmentCombos: 60,
  qualifiedAugmentItems: 120
})

interface SiteElement {
  textContent: string
  href: string
  hidden: boolean
  disabled: boolean
  listeners: Map<string, () => void>
  addEventListener: (event: string, callback: () => void) => void
}

function render(
  fetcher: (url: string, options?: RequestInit) => Promise<Response>,
  withIndex = false
) {
  const elements = new Map<string, SiteElement>()
  for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    const listeners = new Map<string, () => void>()
    const node: SiteElement = {
      textContent: '',
      href: match[0].match(/href="([^"]+)"/)?.[1] ?? '',
      hidden: /\bhidden\b/.test(match[0]),
      disabled: false,
      listeners,
      addEventListener: (event, callback) => {
        listeners.set(event, callback)
      }
    }
    for (const property of ['innerHTML', 'outerHTML'])
      Object.defineProperty(node, property, {
        set: () => {
          throw new Error(`Unsafe DOM write: ${property}`)
        }
      })
    elements.set(match[1], node)
  }
  const fetch = vi.fn((url: string, options?: RequestInit) =>
      !withIndex && url.endsWith('/stats/index.json')
        ? Promise.resolve(new Response(null, { status: 404 }))
        : fetcher(url, options)
    ),
    timeout = vi.fn(() => AbortSignal.timeout(8000))
  runInNewContext(script, {
    document: {
      getElementById: (id: string) => {
        if (!elements.has(id)) throw new Error(`Missing HTML element: ${id}`)
        return elements.get(id)
      }
    },
    fetch,
    AbortSignal: { timeout },
    TextDecoder,
    console
  })
  const node = (id: string) => elements.get(id)!
  const settled = async () => {
    await vi.waitFor(() => {
      expect(node('release-status').textContent).not.toBe('')
      expect(node('stats-status').textContent).not.toBe('')
      expect(node('refresh-stats').disabled).toBe(false)
    })
  }
  return { node, fetch, timeout, settled }
}

describe('standalone site security and contract rendering', () => {
  it('discloses default anonymous contribution consistently with opt-out and preview', () => {
    expect(html).not.toContain('默认关闭')
    expect(html.match(/默认开启纯匿名(?:海斗)?统计/g)).toHaveLength(2)
    expect(html).toContain('预览脱敏 JSON')
    expect(html).toContain('随时关闭贡献')
    expect(html).not.toContain('清理重置')
    expect(html).toContain('关闭贡献不会重置')
    for (const field of [
      '账号',
      '昵称',
      'QQ',
      'Riot ID',
      'PUUID',
      'Account ID',
      '原始对局 ID',
      '精确时间',
      '聊天记录'
    ])
      expect(html).toContain(field)
    expect(html).toContain('新安装与旧版配置升级均会一次性开启')
    expect(html).toContain('手动关闭会持续保留')
    expect(html).toContain('关闭贡献仍可只读使用聚合数据')
    expect(html).toContain('不保留访客访问日志')
  })
  it('contains only the standalone files, screenshots and local resource dependencies', () => {
    expect(readdirSync(directory).sort()).toEqual([
      'README.md',
      'app.js',
      'favicon.png',
      'index.html',
      'screenshots',
      'styles.css'
    ])
    expect(
      [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)].map((match) => match[1])
    ).toEqual(['/favicon.png', '/favicon.png', '/styles.css', '/app.js'])
    const favicon = join(directory, 'favicon.png')
    expect(lstatSync(favicon).isFile()).toBe(true)
    expect(lstatSync(favicon).isSymbolicLink()).toBe(false)
    expect([...readFileSync(favicon).subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(html).not.toMatch(/\bon\w+\s*=|<iframe\b/i)
    expect(
      [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].every((match) => !match[1].trim())
    ).toBe(true)
    expect(css).not.toMatch(/@import|url\s*\(/i)
    expect(script).not.toMatch(
      /\b(?:import|require)\s*\(|\b(?:localStorage|sessionStorage|sendBeacon)\b|document\.cookie/
    )
    expect(html + script + css).not.toMatch(
      /googletagmanager|google-analytics|plausible|umami|cdn\./i
    )
    expect(script).not.toMatch(
      /\.\s*(?:innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write\s*\(|\beval\s*\(/
    )
    expect(script).toContain('textContent')
    expect(html).toContain("connect-src 'self'")
    expect(html).toContain("img-src 'self' data:")
    expect(html).toContain('noscript')
  })
  it('ships real PNG screenshots with existing local image paths and no retired theater', () => {
    const screenshots = join(directory, 'screenshots')
    expect(readdirSync(screenshots).sort()).toEqual([
      'hud-3pick.png',
      'hud-bench.png',
      'hud-fountain.png',
      'main-guide.png',
      'qq-group-qr.png'
    ])
    for (const name of readdirSync(screenshots)) {
      expect(name).toMatch(/\.png$/)
      const file = join(screenshots, name)
      expect(lstatSync(file).isFile()).toBe(true)
      expect(lstatSync(file).isSymbolicLink()).toBe(false)
      expect([...readFileSync(file).subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    }
    const images = [...html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)]
    expect(images.length).toBeGreaterThanOrEqual(4)
    for (const [, source] of images) {
      expect(source).toMatch(/^\/(?:favicon\.png|screenshots\/[a-z0-9-]+\.png)$/)
      expect(lstatSync(join(directory, source.slice(1))).isFile()).toBe(true)
    }
    for (const [, target] of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
      expect(target).toMatch(/^(?:#|\/(?!\/)|https:\/\/github\.com\/mik-myp\/hex-aram-assistant$)/)
    }
    for (const entry of readdirSync(directory))
      expect(lstatSync(join(directory, entry)).isSymbolicLink()).toBe(false)
    expect(html).toContain('三大黄金时刻')
    expect(html).not.toMatch(/战绩本|复盘台|分享卡|心愿卡|tab-(?:pick|champ|fountain|recap)/)
    expect(css).not.toMatch(/\.(?:stage|scene|aug|bench|champ-brief|fountain|recap)-/)
  })
  it('renders complete same-origin downloads, SHA-256 and aggregate progress', async () => {
    const view = render(async (url) =>
      Response.json(url.includes('downloads') ? manifest() : summary())
    )
    await view.settled()
    expect(view.node('setup-link').href).toBe('/downloads/HexBuddy-Setup-0.9.4.exe')
    expect(view.node('setup-link-label').textContent).toBe('下载安装版')
    expect(view.node('portable-link').href).toBe('/downloads/HexBuddy-Portable-0.9.4.exe')
    expect(view.node('portable-link-label').textContent).toBe('下载便携版')
    expect(view.node('setup-sha').textContent).toBe(sha256)
    expect(view.node('setup-checksum').hidden).toBe(false)
    expect(view.node('release-status').textContent).toContain('v0.9.4')
    for (const [id, value] of Object.entries({
      patch: '16.23',
      matches: '30',
      heroes: '10',
      items: '120',
      combos: '60'
    })) {
      expect(view.node(`stat-${id}`).textContent).toBe(value)
    }
    expect(view.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/downloads/latest.json',
      '/api/v1/stats/index.json',
      '/api/v1/stats/summary.json'
    ])
    for (const [, options] of view.fetch.mock.calls)
      expect(options).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' })
    expect(view.timeout.mock.calls).toEqual([[8000], [8000], [8000]])
  })
  it.each(['404', 'network', 'invalid-json'])(
    'keeps unavailable downloads on the same page and clears counts on %s',
    async (failure) => {
      const view = render(async () => {
        if (failure === 'network') throw new TypeError('network unavailable')
        return failure === '404' ? new Response(null, { status: 404 }) : new Response('{invalid')
      })
      await view.settled()
      expect(view.node('setup-link').href).toBe(unavailableDownload)
      expect(view.node('setup-link-label').textContent).toBe('安装版暂不可用')
      expect(view.node('portable-link').href).toBe(unavailableDownload)
      expect(view.node('portable-link-label').textContent).toBe('便携版暂不可用')
      expect(view.node('setup-checksum').hidden).toBe(true)
      expect(view.node('release-status').textContent).toContain('镜像清单暂不可用')
      expect(view.node('release-status').textContent).toContain('刷新页面')
      expect(view.node('stat-matches').textContent).toBe('—')
      expect(view.node('stats-status').textContent).toBe('聚合服务连接中 / 可离线使用内置种子')
    }
  )
  it('keeps requests independent when only one API is available', async () => {
    const view = render(async (url) =>
      url.includes('downloads') ? Response.json(manifest()) : new Response(null, { status: 404 })
    )
    await view.settled()
    expect(view.node('setup-link').href).toContain('/downloads/')
    expect(view.node('stat-matches').textContent).toBe('—')
  })
  it('rejects injected text, unsafe names, incomplete assets, wrong digest and inconsistent summary', async () => {
    const injected = '<img src=x onerror=alert(1)>'
    const good = manifest()
    for (const raw of [
      { ...good, version: injected },
      { ...good, assets: good.assets.slice(0, 1) },
      { ...good, assets: [{ ...good.assets[0], name: '../Setup.exe' }, good.assets[1]] },
      { ...good, assets: [{ ...good.assets[0], sha256: injected }, good.assets[1]] }
    ]) {
      const view = render(async (url) =>
        Response.json(
          url.includes('downloads') ? raw : { ...summary(), playerSamples: 301, patch: injected }
        )
      )
      await view.settled()
      expect(view.node('setup-link').href).toBe(unavailableDownload)
      expect(view.node('stat-patch').textContent).toBe('—')
      expect(view.node('setup-sha').textContent).toBe('')
    }
  })
  it('ignores supplied executable URLs and unrelated fields', async () => {
    const raw = manifest()
    const view = render(async (url) =>
      Response.json(
        url.includes('downloads')
          ? {
              ...raw,
              assets: raw.assets.map((asset) => ({ ...asset, url: 'javascript:alert(1)' })),
              releaseNotes: '<script>bad</script>'
            }
          : summary()
      )
    )
    await view.settled()
    expect(view.node('setup-link').href).toBe('/downloads/HexBuddy-Setup-0.9.4.exe')
  })
  it.each(['header', 'stream'])('rejects oversized %s payloads before rendering', async (kind) => {
    const view = render(
      async () =>
        new Response(' '.repeat(65537), {
          headers: kind === 'header' ? { 'content-length': '65537' } : {}
        })
    )
    await view.settled()
    expect(view.node('setup-link').href).toBe(unavailableDownload)
    expect(view.node('stat-matches').textContent).toBe('—')
  })
  it('locks manual refresh, then clears stale counts when a later snapshot fails', async () => {
    let resolveRefresh: (response: Response) => void = () => {}
    let statsReads = 0
    const view = render(async (url) => {
      if (url.includes('downloads')) return Response.json(manifest())
      return ++statsReads === 1
        ? Response.json(summary())
        : new Promise<Response>((resolve) => {
            resolveRefresh = resolve
          })
    })
    await view.settled()
    const refresh = view.node('refresh-stats').listeners.get('click')!
    refresh()
    refresh()
    expect(view.node('refresh-stats').disabled).toBe(true)
    await vi.waitFor(() => expect(statsReads).toBe(2))
    resolveRefresh(new Response(null, { status: 404 }))
    await vi.waitFor(() => expect(view.node('refresh-stats').disabled).toBe(false))
    expect(view.node('stat-matches').textContent).toBe('—')
  })
  it('prefers the index and renders the active patch plus new-patch accumulation without reading legacy summary', async () => {
    const { schemaVersion: _version, ...active } = summary()
    const latest = {
      ...active,
      patch: '16.24',
      matchesCount: 4,
      playerSamples: 40,
      qualifiedAugmentStages: 0,
      qualifiedAugmentCombos: 0,
      qualifiedAugmentItems: 0
    }
    const index = {
      schemaVersion: 1,
      generatedAt: active.generatedAt,
      activePatch: '16.23',
      latestPatch: '16.24',
      totalMatchesCount: 34,
      patches: [latest, active]
    }
    const view = render(
      async (url) => Response.json(url.includes('downloads') ? manifest() : index),
      true
    )
    await view.settled()
    expect(view.node('stat-patch').textContent).toBe('16.23')
    expect(view.node('stat-matches').textContent).toBe('30')
    expect(view.node('stats-status').textContent).toContain('16.24 积累中 4 局 · 近3版本共 34 局')
    expect(view.fetch.mock.calls.map(([url]) => url)).not.toContain('/api/v1/stats/summary.json')
    for (const invalid of [
      { ...index, totalMatchesCount: 35 },
      { ...index, participant: 'private' },
      { ...index, patches: [active, latest] },
      { ...index, patches: [latest, { ...active, nickname: 'private' }] }
    ]) {
      const bad = render(
        async (url) => Response.json(url.includes('downloads') ? manifest() : invalid),
        true
      )
      await bad.settled()
      expect(bad.node('stat-matches').textContent).toBe('—')
      expect(bad.fetch.mock.calls.map(([url]) => url)).not.toContain('/api/v1/stats/summary.json')
    }
  })
})
