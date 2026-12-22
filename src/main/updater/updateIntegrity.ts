import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { GithubReleaseAsset } from './changelogFallback'

export function publishedSha256(digest: string | null | undefined): string | null {
  return digest?.match(/^sha256:([a-f\d]{64})$/i)?.[1].toLowerCase() ?? null
}

export async function isValidUpdateAsset(
  path: string,
  asset: GithubReleaseAsset
): Promise<boolean> {
  try {
    const file = await stat(path)
    if (!file.isFile() || file.size <= 0 || (asset.size > 0 && file.size !== asset.size))
      return false
    const expected = publishedSha256(asset.digest)
    // Every automatic install, including this process's downloads, requires a trusted digest.
    if (!expected) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex') === expected
  } catch {
    return false
  }
}
