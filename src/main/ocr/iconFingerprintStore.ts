import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { app, nativeImage } from 'electron'
import {
  compileIconTemplate,
  decodeFingerprintBytesBase64,
  encodeFingerprintBytesBase64,
  extractTemplateBytesFromPixels,
  ICON_FP_SIZE,
  type CompiledIconTemplate,
  type SerializedIconFingerprintMap
} from '@shared/iconMatcher'
import type { AugmentMeta } from '@shared/types'
import { logDiag } from '../logger/diagLogger'

let rawEntries: Record<string, string> = {}
let userHealedEntries: Record<string, string> = {}
let storeVersion = 0
const compiledByCatalog = new WeakMap<
  Record<string, AugmentMeta>,
  { version: number; count: number; templates: CompiledIconTemplate[] }
>()
let initialized = false
let healingInFlight = false
const compiledPresence = new Map<string, { version: number; valid: boolean }>()

/** A raw entry alone is insufficient: malformed or constant fingerprints cannot recognize a card. */
export function hasCompiledIconFingerprint(id: string): boolean {
  const cached = compiledPresence.get(id)
  if (cached?.version === storeVersion) return cached.valid
  const encoded = rawEntries[id]
  const valid = Boolean(encoded && compileIconTemplate(id, decodeFingerprintBytesBase64(encoded)))
  compiledPresence.set(id, { version: storeVersion, valid })
  return valid
}

function resolveBundledFpPath(): string {
  const prod = resolve(process.resourcesPath || '', 'seed-data/augment-icon-fingerprints.json')
  if (existsSync(prod)) return prod
  const dev =
    typeof app?.getAppPath === 'function'
      ? resolve(app.getAppPath(), 'resources/seed-data/augment-icon-fingerprints.json')
      : ''
  if (dev && existsSync(dev)) return dev
  return resolve(process.cwd(), 'resources/seed-data/augment-icon-fingerprints.json')
}

function resolveUserCacheFpPath(): string | null {
  if (typeof app?.getPath !== 'function') return null
  return resolve(app.getPath('userData'), 'augment-icon-fingerprints-cache.json')
}

export async function initIconFingerprintStore(): Promise<number> {
  if (initialized) return Object.keys(rawEntries).length
  initialized = true

  const healed: Record<string, string> = {}
  const userPath = resolveUserCacheFpPath()
  if (userPath && existsSync(userPath)) {
    try {
      const parsed = JSON.parse(await readFile(userPath, 'utf-8')) as SerializedIconFingerprintMap
      if (parsed?.entries && typeof parsed.entries === 'object') {
        Object.assign(healed, parsed.entries)
      }
    } catch {
      // ignore corrupted user cache
    }
  }

  const bundled: Record<string, string> = {}
  const bundledPath = resolveBundledFpPath()
  if (existsSync(bundledPath)) {
    try {
      const parsed = JSON.parse(
        await readFile(bundledPath, 'utf-8')
      ) as SerializedIconFingerprintMap
      if (parsed?.entries && typeof parsed.entries === 'object') {
        Object.assign(bundled, parsed.entries)
      }
    } catch (err) {
      logDiag('ICON-FP', `Failed to load bundled fingerprints: ${String(err).slice(0, 120)}`)
    }
  }

  // Keep only user-healed entries not shipped in the bundled file so app updates always take precedence.
  userHealedEntries = {}
  for (const [id, fp] of Object.entries(healed)) {
    if (!bundled[id]) userHealedEntries[id] = fp
  }
  rawEntries = { ...userHealedEntries, ...bundled }
  storeVersion++
  const count = Object.keys(rawEntries).length
  logDiag('ICON-FP', `Loaded ${count} offline augment icon fingerprints`)
  return count
}

export function getCompiledIconTemplates(
  augments: Record<string, AugmentMeta>
): CompiledIconTemplate[] {
  const keys = Object.keys(augments)
  const cached = compiledByCatalog.get(augments)
  if (cached && cached.version === storeVersion && cached.count === keys.length) {
    return cached.templates
  }

  const next: CompiledIconTemplate[] = []
  for (const id of keys) {
    const b64 = rawEntries[id]
    if (!b64) continue
    const bytes = decodeFingerprintBytesBase64(b64)
    const tpl = compileIconTemplate(id, bytes, augments[id]?.rarity)
    if (tpl) next.push(tpl)
  }

  compiledByCatalog.set(augments, { version: storeVersion, count: keys.length, templates: next })
  return next
}

export function getIconFingerprintCount(): number {
  return Object.keys(rawEntries).length
}

/**
 * Lazily fetches & caches fingerprints for newly added patch augments not yet in the bundled file.
 */
export async function healMissingIconFingerprints(
  augments: Record<string, AugmentMeta>,
  signal?: AbortSignal
): Promise<void> {
  if (healingInFlight || signal?.aborted) return
  const missing = Object.values(augments).filter((a) => a.iconUrl && !rawEntries[a.id])
  if (missing.length === 0) return

  healingInFlight = true
  try {
    const healedEntries: Record<string, string> = {}
    for (const aug of missing.slice(0, 24)) {
      if (signal?.aborted) break
      try {
        const res = await fetch(aug.iconUrl, {
          signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
        })
        if (!res.ok) continue
        const buf = Buffer.from(await res.arrayBuffer())
        if (signal?.aborted) break
        const img = nativeImage.createFromBuffer(buf)
        if (img.isEmpty()) continue
        const sz = img.getSize()
        const bmp = img.toBitmap()
        const fp = extractTemplateBytesFromPixels(
          new Uint8Array(bmp.buffer, bmp.byteOffset, bmp.byteLength),
          sz.width,
          sz.height,
          true
        )
        const encoded = encodeFingerprintBytesBase64(fp)
        healedEntries[aug.id] = encoded
      } catch {
        // non-fatal
      }
    }

    if (signal?.aborted) return
    const healedIds = Object.keys(healedEntries)
    if (healedIds.length > 0) {
      Object.assign(rawEntries, healedEntries)
      Object.assign(userHealedEntries, healedEntries)
      storeVersion++
      const userPath = resolveUserCacheFpPath()
      if (userPath) {
        const payload: SerializedIconFingerprintMap = {
          version: 1,
          size: ICON_FP_SIZE,
          entries: userHealedEntries
        }
        const tmpPath = `${userPath}.tmp`
        await mkdir(dirname(userPath), { recursive: true })
        await writeFile(tmpPath, JSON.stringify(payload), 'utf-8')
        await rename(tmpPath, userPath)
      }
      logDiag('ICON-FP', `Auto-healed ${healedIds.length} new patch augment icon fingerprints`)
    }
  } finally {
    healingInFlight = false
  }
}
