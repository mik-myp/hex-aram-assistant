import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseSeedBundle } from '@shared/seedBundleSchema'
import type { SeedBundle } from '@shared/types'
import { resolveBundledSeedPath, resolveCachedBundlePath } from './syncHelpers'

/** Disk fallback and atomic persistence shared by base-dataset and CN-overlay sync. */
export async function readBundledFromDisk(): Promise<SeedBundle | null> {
  const path = resolveBundledSeedPath()
  if (!existsSync(path)) return null
  try {
    return parseSeedBundle(JSON.parse(await readFile(path, 'utf-8')))
  } catch (err) {
    console.warn('[DataSync] Failed to parse bundled seed:', err)
    return null
  }
}

export async function getCachedBundleBytes(): Promise<number> {
  const result = await stat(resolveCachedBundlePath()).catch(() => null)
  return result?.size ?? 0
}

export async function writeCachedBundle(bundle: SeedBundle): Promise<void> {
  const path = resolveCachedBundlePath(),
    temporary = `${path}.tmp`
  await mkdir(dirname(path), { recursive: true })
  await writeFile(temporary, JSON.stringify(bundle), 'utf-8')
  await rename(temporary, path)
}
