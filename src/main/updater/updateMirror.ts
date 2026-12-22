import { DEFAULT_CN_STATS_ENDPOINT, parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import type { UpdateChannel } from '@shared/types'
import { isPrereleaseVersion, normalizeVersion } from '@shared/semver'
import { isSafeReleaseAssetName, type GithubReleaseAsset } from './changelogFallback'
import { publishedSha256 } from './updateIntegrity'

export interface MirrorReleaseAsset {
  name: string
  size: number
  sha256: string
  url?: string
}

export interface MirrorReleaseManifest {
  schemaVersion: 1
  version: string
  tag: string
  publishedAt: string | null
  releasePageUrl?: string
  releaseNotes?: string
  assets: MirrorReleaseAsset[]
}

export const MAX_RELEASE_ASSET_BYTES = 512 * 1024 * 1024
const MAX_MANIFEST_BYTES = 64 * 1024
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Statistics development endpoints are never eligible to serve executable updates. */
export function mirrorOrigin(endpoint: unknown): string | null {
  const origin = parseCnStatsEndpoint(endpoint)
  if (!origin) return null
  const url = new URL(origin),
    host = url.hostname.replace(/\.$/, '').toLowerCase()
  return url.port || host === 'invalid' || host.endsWith('.invalid') ? null : origin
}

function safeUrl(value: unknown, origin: string | null): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.origin === origin || url.origin === 'https://github.com')
      ? url.href
      : null
  } catch {
    return null
  }
}

/** Unknown fields are discarded; one malformed asset invalidates the entire snapshot. */
export function parseMirrorReleaseManifest(
  raw: unknown,
  mirrorEndpoint = DEFAULT_CN_STATS_ENDPOINT
): MirrorReleaseManifest | null {
  if (
    !record(raw) ||
    raw.schemaVersion !== 1 ||
    typeof raw.version !== 'string' ||
    !raw.version ||
    normalizeVersion(raw.version) !== raw.version ||
    raw.tag !== `v${raw.version}` ||
    !Array.isArray(raw.assets) ||
    raw.assets.length < 1 ||
    raw.assets.length > 8
  )
    return null
  if (
    raw.publishedAt !== null &&
    (typeof raw.publishedAt !== 'string' ||
      raw.publishedAt.length > 64 ||
      !/^\d{4}-\d{2}-\d{2}T/.test(raw.publishedAt) ||
      !Number.isFinite(Date.parse(raw.publishedAt)))
  )
    return null
  if (
    raw.releaseNotes !== undefined &&
    (typeof raw.releaseNotes !== 'string' || raw.releaseNotes.length > 48_000)
  )
    return null
  const origin = mirrorOrigin(mirrorEndpoint)
  const releasePageUrl =
    raw.releasePageUrl === undefined ? undefined : safeUrl(raw.releasePageUrl, origin)
  if (releasePageUrl === null) return null
  const assets: MirrorReleaseAsset[] = []
  const names = new Set<string>()
  for (const item of raw.assets) {
    if (
      !record(item) ||
      !isSafeReleaseAssetName(item.name) ||
      ![`HexBuddy-Setup-${raw.version}.exe`, `HexBuddy-Portable-${raw.version}.exe`].includes(
        item.name
      ) ||
      names.has(item.name.toLowerCase()) ||
      !Number.isSafeInteger(item.size) ||
      typeof item.size !== 'number' ||
      item.size <= 0 ||
      item.size > MAX_RELEASE_ASSET_BYTES ||
      typeof item.sha256 !== 'string' ||
      !/^[a-f\d]{64}$/i.test(item.sha256)
    )
      return null
    const url = item.url === undefined ? undefined : safeUrl(item.url, origin)
    if (url === null) return null
    names.add(item.name.toLowerCase())
    assets.push({
      name: item.name,
      size: item.size,
      sha256: item.sha256.toLowerCase(),
      ...(url ? { url } : {})
    })
  }
  return {
    schemaVersion: 1,
    version: raw.version,
    tag: raw.tag as string,
    publishedAt: raw.publishedAt as string | null,
    ...(releasePageUrl ? { releasePageUrl } : {}),
    ...(typeof raw.releaseNotes === 'string' ? { releaseNotes: raw.releaseNotes } : {}),
    assets
  }
}

export function buildMirrorDownloadUrls(
  asset: GithubReleaseAsset,
  githubUrl: string,
  mirrorEndpoint: string
): string[] {
  const urls: string[] = []
  const origin = mirrorOrigin(mirrorEndpoint)
  if (origin && isSafeReleaseAssetName(asset.name) && publishedSha256(asset.digest)) {
    urls.push(`${origin}/downloads/${encodeURIComponent(asset.name)}`)
  }
  urls.push(githubUrl, `https://ghfast.top/${githubUrl}`, `https://gh-proxy.com/${githubUrl}`)
  return [...new Set(urls)]
}

/** Bound the decoded stream too: Content-Length is optional and can be dishonest. */
export async function fetchMirrorLatestManifest(
  mirrorEndpoint: string,
  userAgent: string,
  channel: UpdateChannel = 'stable',
  signal?: AbortSignal
): Promise<MirrorReleaseManifest | null> {
  const origin = mirrorOrigin(mirrorEndpoint)
  if (!origin) return null
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    signal?.throwIfAborted()
    const filename = channel === 'prerelease' ? 'prerelease.json' : 'latest.json'
    const response = await fetch(`${origin}/downloads/${filename}`, {
      headers: { Accept: 'application/json', 'User-Agent': userAgent },
      signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])]),
      redirect: 'error',
      credentials: 'omit'
    })
    if (
      !response.ok ||
      Number(response.headers.get('content-length')) > MAX_MANIFEST_BYTES ||
      !response.body
    ) {
      await response.body?.cancel()
      return null
    }
    reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > MAX_MANIFEST_BYTES) return null
      chunks.push(chunk.value)
    }
    const manifest = parseMirrorReleaseManifest(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))),
      origin
    )
    return manifest && (channel === 'prerelease' || !isPrereleaseVersion(manifest.version))
      ? manifest
      : null
  } catch {
    return null
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}
