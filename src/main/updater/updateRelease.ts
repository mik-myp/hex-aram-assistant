import { fetchMirrorLatestManifest } from './updateMirror'
import { fetchFallbackChangelogSection, isSafeReleaseAssetName, normalizeVersion, type GithubReleaseAsset } from './changelogFallback'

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

function parseGithubRelease(raw: unknown): LatestRelease | null {
  if (!raw || typeof raw !== 'object' || !('tag_name' in raw) || typeof raw.tag_name !== 'string' ||
      !/^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(raw.tag_name)) return null
  const data = raw as Record<string, unknown>
  const assets: GithubReleaseAsset[] = []
  for (const item of Array.isArray(data.assets) ? data.assets : []) {
    if (!item || typeof item !== 'object') continue
    const asset = item as Record<string, unknown>
    if (!isSafeReleaseAssetName(asset.name) || !Number.isSafeInteger(asset.size) ||
        typeof asset.size !== 'number' || asset.size <= 0 || asset.size > 512 * 1024 * 1024 ||
        typeof asset.browser_download_url !== 'string') continue
    let url: URL
    try { url = new URL(asset.browser_download_url) } catch { continue }
    if (url.protocol !== 'https:' || url.username || url.password) continue
    assets.push({ name: asset.name, size: asset.size, browser_download_url: url.href,
      digest: typeof asset.digest === 'string' ? asset.digest : null })
  }
  return { tag_name: raw.tag_name, html_url: typeof data.html_url === 'string' ? data.html_url : RELEASES_PAGE_URL,
    body: typeof data.body === 'string' ? data.body.slice(0, 48_000) : '',
    published_at: typeof data.published_at === 'string' ? data.published_at : null, assets }
}

/** API authority first, operator manifest second, digest-free HTML last. */
export async function fetchLatestRelease(mirrorEndpoint: string, userAgent: string): Promise<LatestRelease> {
  try {
    const res = await fetch(RELEASE_API_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': userAgent },
      signal: AbortSignal.timeout(10000)
    })
    if (res.ok) {
      const release = parseGithubRelease(await res.json())
      if (release) return release
    } else await res.body?.cancel()
  } catch { /* The bounded mirror and HTML requests handle network errors as well as HTTP failures. */ }
  const mirror = await fetchMirrorLatestManifest(mirrorEndpoint, userAgent)
  if (mirror) {
    const base = `https://github.com/${GITHUB_REPO}/releases/download/${encodeURIComponent(mirror.tag)}`
    return { tag_name: mirror.tag, html_url: mirror.releasePageUrl || RELEASES_PAGE_URL,
      body: mirror.releaseNotes || '', published_at: mirror.publishedAt,
      assets: mirror.assets.map(asset => ({ name: asset.name, size: asset.size, digest: `sha256:${asset.sha256}`,
        browser_download_url: `${base}/${encodeURIComponent(asset.name)}` })) }
  }
  const htmlRes = await fetch(RELEASES_PAGE_URL, { method: 'HEAD', signal: AbortSignal.timeout(10000),
    redirect: 'follow', headers: { 'User-Agent': userAgent } })
  const page = new URL(htmlRes.url)
  const tagMatch = page.origin === 'https://github.com' &&
    page.pathname.match(/^\/mik-myp\/hex-aram-assistant\/releases\/tag\/([^/]+)$/)
  if (!htmlRes.ok || !tagMatch) throw new Error('未解析到有效 GitHub Release 版本号')
  const tag = decodeURIComponent(tagMatch[1]), ver = normalizeVersion(tag)
  if (!/^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) throw new Error('未解析到有效版本号')
  const dlBase = `https://github.com/${GITHUB_REPO}/releases/download/${encodeURIComponent(tag)}`
  return { tag_name: tag, html_url: page.href, body: await fetchFallbackChangelogSection(GITHUB_REPO, tag, ver),
    published_at: null, assets: ['Setup', 'Portable'].map(kind => ({ name: `HexBuddy-${kind}-${ver}.exe`, size: 0,
      digest: null, browser_download_url: `${dlBase}/HexBuddy-${kind}-${ver}.exe` })) }
}
