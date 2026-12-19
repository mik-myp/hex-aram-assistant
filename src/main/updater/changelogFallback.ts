import { extractChangelogSection } from '@shared/changelogParser'
export { normalizeVersion, compareSemver } from '@shared/semver'

export interface GithubReleaseAsset {
  name: string
  size: number
  digest?: string | null
  browser_download_url: string
}

export function isSafeReleaseAssetName(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z0-9._-]+\.exe$/i.test(name) && !name.includes('..')
}

export function sanitizeReleasePageUrl(url: unknown, fallback: string): string {
  if (typeof url !== 'string') return fallback
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' && parsed.hostname === 'github.com') {
      return parsed.toString()
    }
  } catch {
    // ignore malformed URL
  }
  return fallback
}

export function selectMatchingReleaseAsset(
  assets: GithubReleaseAsset[],
  isPortable: boolean
): GithubReleaseAsset | null {
  const exeAssets = assets.filter((a) => isSafeReleaseAssetName(a.name))
  if (exeAssets.length === 0) return null

  if (isPortable) {
    return exeAssets.find((a) => /portable/i.test(a.name)) || exeAssets[0]
  }
  return (
    exeAssets.find((a) => /setup/i.test(a.name)) ||
    exeAssets.find((a) => !/portable/i.test(a.name)) ||
    exeAssets[0]
  )
}

export async function fetchFallbackChangelogSection(
  githubRepo: string,
  tag: string,
  ver: string,
  signal?: AbortSignal
): Promise<string> {
  const candidates = [
    `https://cdn.jsdelivr.net/gh/${githubRepo}@${tag}/CHANGELOG.md`,
    `https://raw.githubusercontent.com/${githubRepo}/${tag}/CHANGELOG.md`
  ]
  for (const url of candidates) {
    signal?.throwIfAborted()
    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([AbortSignal.timeout(5000), ...(signal ? [signal] : [])])
      })
      if (!res.ok) continue
      const md = await res.text()
      const section = extractChangelogSection(md, ver)
      if (section) return section
    } catch {
      // try next mirror
    }
  }
  return ''
}
