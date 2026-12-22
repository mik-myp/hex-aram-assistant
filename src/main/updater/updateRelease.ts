import { fetchMirrorLatestManifest } from './updateMirror'
import {
  fetchFallbackChangelogSection,
  isSafeReleaseAssetName,
  normalizeVersion,
  type GithubReleaseAsset
} from './changelogFallback'
import { compareSemver, isPrereleaseVersion } from '@shared/semver'
import type { UpdateChannel } from '@shared/types'

export const GITHUB_REPO = 'mik-myp/hex-aram-assistant'
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`
const RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`

export interface LatestRelease {
  tag_name: string
  html_url: string
  body: string
  published_at: string | null
  assets: GithubReleaseAsset[]
}

function parseGithubRelease(raw: unknown, channel: UpdateChannel): LatestRelease | null {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('tag_name' in raw) ||
    typeof raw.tag_name !== 'string' ||
    !normalizeVersion(raw.tag_name)
  )
    return null
  const data = raw as Record<string, unknown>
  if (
    data.draft === true ||
    (channel === 'stable' && (data.prerelease === true || isPrereleaseVersion(raw.tag_name)))
  )
    return null
  const assets: GithubReleaseAsset[] = []
  for (const item of Array.isArray(data.assets) ? data.assets : []) {
    if (!item || typeof item !== 'object') continue
    const asset = item as Record<string, unknown>
    if (
      !isSafeReleaseAssetName(asset.name) ||
      !Number.isSafeInteger(asset.size) ||
      typeof asset.size !== 'number' ||
      asset.size <= 0 ||
      asset.size > 512 * 1024 * 1024 ||
      typeof asset.browser_download_url !== 'string'
    )
      continue
    let url: URL
    try {
      url = new URL(asset.browser_download_url)
    } catch {
      continue
    }
    if (url.protocol !== 'https:' || url.username || url.password) continue
    assets.push({
      name: asset.name,
      size: asset.size,
      browser_download_url: url.href,
      digest: typeof asset.digest === 'string' ? asset.digest : null
    })
  }
  return {
    tag_name: raw.tag_name,
    html_url: typeof data.html_url === 'string' ? data.html_url : RELEASES_PAGE_URL,
    body: typeof data.body === 'string' ? data.body.slice(0, 48_000) : '',
    published_at: typeof data.published_at === 'string' ? data.published_at : null,
    assets
  }
}

/** API authority first, operator manifest second, digest-free HTML last. */
export async function fetchLatestRelease(
  mirrorEndpoint: string,
  userAgent: string,
  channel: UpdateChannel = 'stable',
  signal?: AbortSignal
): Promise<LatestRelease> {
  signal?.throwIfAborted()
  try {
    let selected: LatestRelease | null = null
    const requestSignal = AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])])
    for (let page = 1; page <= 10; page++) {
      const url =
        channel === 'stable'
          ? RELEASE_API_URL
          : `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=100&page=${page}`
      const res = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': userAgent },
        signal: requestSignal
      })
      if (!res.ok) {
        await res.body?.cancel()
        throw new Error(`GitHub HTTP ${res.status}`)
      }
      const raw: unknown = await res.json()
      const candidates = channel === 'stable' ? [raw] : Array.isArray(raw) ? raw : []
      for (const candidate of candidates) {
        const release = parseGithubRelease(candidate, channel)
        if (release && (!selected || compareSemver(release.tag_name, selected.tag_name) > 0))
          selected = release
      }
      if (channel === 'stable' || !res.headers.get('link')?.includes('rel="next"')) {
        if (selected) return selected
        break
      }
    }
  } catch {
    /* The bounded mirror and HTML requests handle network errors as well as HTTP failures. */
  }
  signal?.throwIfAborted()
  const mirrors = await Promise.all(
    (channel === 'prerelease' ? (['prerelease', 'stable'] as const) : (['stable'] as const)).map(
      (candidate) => fetchMirrorLatestManifest(mirrorEndpoint, userAgent, candidate, signal)
    )
  )
  signal?.throwIfAborted()
  const mirror = mirrors
    .filter((candidate) => candidate !== null)
    .sort((left, right) => compareSemver(right.version, left.version))[0]
  if (mirror) {
    const base = `https://github.com/${GITHUB_REPO}/releases/download/${encodeURIComponent(mirror.tag)}`
    return {
      tag_name: mirror.tag,
      html_url: mirror.releasePageUrl || RELEASES_PAGE_URL,
      body: mirror.releaseNotes || '',
      published_at: mirror.publishedAt,
      assets: mirror.assets.map((asset) => ({
        name: asset.name,
        size: asset.size,
        digest: `sha256:${asset.sha256}`,
        browser_download_url: `${base}/${encodeURIComponent(asset.name)}`
      }))
    }
  }
  const htmlRes = await fetch(RELEASES_PAGE_URL, {
    method: 'HEAD',
    signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]),
    redirect: 'follow',
    headers: { 'User-Agent': userAgent }
  })
  const page = new URL(htmlRes.url)
  const tagMatch =
    page.origin === 'https://github.com' &&
    page.pathname.match(/^\/mik-myp\/hex-aram-assistant\/releases\/tag\/([^/]+)$/)
  if (!htmlRes.ok || !tagMatch) throw new Error('未解析到有效 GitHub Release 版本号')
  const tag = decodeURIComponent(tagMatch[1]),
    ver = normalizeVersion(tag)
  if (!ver || isPrereleaseVersion(ver)) throw new Error('未解析到有效正式版本号')
  const dlBase = `https://github.com/${GITHUB_REPO}/releases/download/${encodeURIComponent(tag)}`
  return {
    tag_name: tag,
    html_url: page.href,
    body: await fetchFallbackChangelogSection(GITHUB_REPO, tag, ver, signal),
    published_at: null,
    assets: ['Setup', 'Portable'].map((kind) => ({
      name: `HexBuddy-${kind}-${ver}.exe`,
      size: 0,
      digest: null,
      browser_download_url: `${dlBase}/HexBuddy-${kind}-${ver}.exe`
    }))
  }
}
