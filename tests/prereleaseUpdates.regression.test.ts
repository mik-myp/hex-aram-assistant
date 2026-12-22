import { afterEach, describe, expect, it, vi } from 'vitest'
import { compareSemver, isPrereleaseVersion, normalizeVersion } from '../src/shared/semver'
import { DEFAULT_USER_PREFERENCES, sanitizeUserPreferences } from '../src/shared/configSchema'
import { fetchLatestRelease } from '../src/main/updater/updateRelease'
import { fetchMirrorLatestManifest } from '../src/main/updater/updateMirror'

const origin = 'https://hex.000328.xyz'
const release = (version: string, extra = {}) => ({ tag_name: `v${version}`, assets: [], ...extra })
const manifest = (version: string) => ({
  schemaVersion: 1,
  version,
  tag: `v${version}`,
  publishedAt: null,
  assets: [{ name: `HexBuddy-Setup-${version}.exe`, size: 10, sha256: 'a'.repeat(64) }]
})

afterEach(() => vi.unstubAllGlobals())

describe('SemVer prerelease ordering', () => {
  it('orders stable, numeric beta identifiers, RC and final versions', () => {
    const versions = [
      '1.0.9',
      '1.1.0-alpha',
      '1.1.0-alpha.1',
      '1.1.0-beta.1',
      '1.1.0-beta.2',
      '1.1.0-beta.10',
      '1.1.0-rc.1',
      '1.1.0'
    ]
    for (let index = 1; index < versions.length; index++) {
      expect(compareSemver(versions[index - 1], versions[index])).toBe(-1)
      expect(compareSemver(versions[index], versions[index - 1])).toBe(1)
    }
    expect(normalizeVersion(' v1.1.0-beta.1 ')).toBe('1.1.0-beta.1')
    expect(compareSemver('1.1.0-beta.1+build.2', 'v1.1.0-beta.1+build.3')).toBe(0)
    expect(isPrereleaseVersion('1.1.0+build-beta')).toBe(false)
    expect(compareSemver('1.1.0-1', '1.1.0-alpha')).toBe(-1)
    expect(compareSemver('999999999999999999.0.0', '999999999999999998.0.0')).toBe(1)
  })
  it.each(['1.1.0-beta.01', '01.1.0', '1.1', '1.1.0-', '1.1.0-beta..1', '1.1.0-beta_1'])(
    'rejects invalid %s',
    (version) => {
      expect(normalizeVersion(version)).toBe('')
      expect(() => compareSemver(version, '1.1.0')).toThrow('SemVer')
    }
  )
  it('defaults old or untrusted preferences to stable and persists explicit prerelease selection', () => {
    expect(DEFAULT_USER_PREFERENCES.updateChannel).toBe('stable')
    for (const updateChannel of [undefined, null, 'beta', 1, {}, 'stable']) {
      expect(sanitizeUserPreferences({ schemaVersion: 6, updateChannel }).updateChannel).toBe(
        'stable'
      )
    }
    const preferences = sanitizeUserPreferences({ updateChannel: 'prerelease' })
    expect(preferences.updateChannel).toBe('prerelease')
    expect(sanitizeUserPreferences(preferences)).toEqual(preferences)
  })
})

describe('release channel discovery', () => {
  it('aborts obsolete GitHub checks without continuing to mirror fallbacks', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(
      (_url: string, options: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          options.signal!.addEventListener('abort', () => reject(options.signal!.reason), {
            once: true
          })
        })
    )
    vi.stubGlobal('fetch', fetchMock)
    const checking = fetchLatestRelease(origin, 'test', 'stable', controller.signal)
    controller.abort()
    await expect(checking).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][1].signal?.aborted).toBe(true)
  })

  it('cancels both manifest fallback requests when an obsolete check is aborted', async () => {
    const controller = new AbortController()
    const signals: AbortSignal[] = []
    const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
      if (url.includes('api.github.com')) return new Response(null, { status: 403 })
      signals.push(options.signal as AbortSignal)
      return new Promise<Response>((_resolve, reject) => {
        options.signal!.addEventListener('abort', () => reject(options.signal!.reason), {
          once: true
        })
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const checking = fetchLatestRelease(origin, 'test', 'prerelease', controller.signal)
    await vi.waitFor(() => expect(signals).toHaveLength(2))
    controller.abort()
    await expect(checking).rejects.toMatchObject({ name: 'AbortError' })
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('uses the full list and SemVer rather than publication order for prerelease opt-in', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json([
        release('1.1.0-beta.2'),
        release('1.0.9'),
        release('1.1.0-beta.1'),
        release('1.1.0-rc.1'),
        release('9.0.0', { draft: true }),
        release('1.1.0-beta.01')
      ])
    )
    vi.stubGlobal('fetch', fetchMock)
    expect((await fetchLatestRelease(origin, 'test', 'prerelease')).tag_name).toBe('v1.1.0-rc.1')
    expect(fetchMock.mock.calls[0]).toBeDefined()
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/releases?per_page=100&page=1')
  })
  it('selects a higher stable release in the prerelease channel', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([release('1.1.0-beta.2'), release('1.1.0')]))
    )
    expect((await fetchLatestRelease(origin, 'test', 'prerelease')).tag_name).toBe('v1.1.0')
  })
  it('follows bounded API pagination before selecting the highest version', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('page=1')
          ? Response.json([release('1.1.0-beta.1')], { headers: { link: '<unused>; rel="next"' } })
          : Response.json([release('1.1.0-rc.1')])
      )
    )
    expect((await fetchLatestRelease(origin, 'test', 'prerelease')).tag_name).toBe('v1.1.0-rc.1')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('rejects prerelease data from the stable API and stable mirror', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('api.github.com'))
        return Response.json(release('1.1.0-beta.1', { prerelease: true }))
      if (url.endsWith('latest.json')) return Response.json(manifest('1.1.0-beta.1'))
      throw new Error('No stable release')
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchLatestRelease(origin, 'test')).rejects.toThrow('No stable release')
    expect(fetchMock.mock.calls[0][0]).toContain('/releases/latest')
    expect(fetchMock.mock.calls.some(([url]) => url.includes('prerelease.json'))).toBe(false)
  })
  it.each([
    ['1.1.0-beta.2', '1.0.9', '1.1.0-beta.2'],
    ['1.1.0-beta.2', '1.1.0', '1.1.0']
  ])(
    'compares isolated prerelease %s and stable %s mirrors on API failure',
    async (beta, stable, expected) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) =>
          url.includes('api.github.com')
            ? new Response(null, { status: 403 })
            : Response.json(manifest(url.endsWith('prerelease.json') ? beta : stable))
        )
      )
      expect((await fetchLatestRelease(origin, 'test', 'prerelease')).tag_name).toBe(`v${expected}`)
    }
  )
  it('falls back to the stable manifest when the prerelease manifest is not published yet', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('latest.json')
          ? Response.json(manifest('1.0.9'))
          : new Response(null, { status: 404 })
      )
    )
    expect((await fetchLatestRelease(origin, 'test', 'prerelease')).tag_name).toBe('v1.0.9')
  })
  it('only reads the selected mirror filename', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(manifest('1.1.0-beta.1')))
    )
    expect((await fetchMirrorLatestManifest(origin, 'test', 'prerelease'))?.version).toBe(
      '1.1.0-beta.1'
    )
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`${origin}/downloads/prerelease.json`)
  })
})
