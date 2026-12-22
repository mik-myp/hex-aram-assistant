import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { cnRecord, parseCnStatsOverlay } from '@shared/cnStatsSchema'
import type { CnStatsOverlay } from '@shared/cnStatsTypes'

export const CN_OVERLAY_MAX_BYTES = 8 * 1024 * 1024
export type SnapshotSlot = 'legacy' | 'primary' | 'fallback'
export interface CnSnapshot {
  overlay: CnStatsOverlay
  path: string
  etag: string
}
const filename = (slot: SnapshotSlot) => (slot === 'legacy' ? 'cn-overlay' : `cn-overlay-${slot}`)
const digest = (body: string) => createHash('sha256').update(body).digest('hex')

/** Separate endpoint/seed/path keys prevent ETags and old patches leaking across snapshots. */
export class CnOverlayCache {
  constructor(private directory: string) {}
  async load(
    slot: SnapshotSlot,
    endpoint: string,
    targetPatch: string
  ): Promise<CnSnapshot | null> {
    try {
      const stem = filename(slot),
        metaPath = join(this.directory, `${stem}-meta.json`)
      if ((await stat(metaPath)).size > 2048) return null
      const meta: unknown = JSON.parse(await readFile(metaPath, 'utf8'))
      if (
        !cnRecord(meta) ||
        meta.endpoint !== endpoint ||
        (slot !== 'legacy' && meta.targetPatch !== targetPatch)
      )
        return null
      const path = join(this.directory, `${stem}.json`)
      if ((await stat(path)).size > CN_OVERLAY_MAX_BYTES) return null
      const body = await readFile(path, 'utf8')
      // A crash between the two renames must never pair another endpoint's body with stale metadata.
      if (meta.digest !== undefined ? meta.digest !== digest(body) : slot !== 'legacy') return null
      const overlay = parseCnStatsOverlay(JSON.parse(body))
      if (!overlay) return null
      const remotePath = slot === 'legacy' ? 'latest.json' : `${overlay.patch}/cn-overlay.json`
      if (slot !== 'legacy' && meta.path !== remotePath) return null
      return {
        overlay,
        path: remotePath,
        etag: typeof meta.etag === 'string' && meta.etag.length <= 256 ? meta.etag : ''
      }
    } catch {
      return null /* Optional disk evidence; the embedded prior remains available. */
    }
  }
  async save(
    slot: SnapshotSlot,
    endpoint: string,
    targetPatch: string,
    snapshot: CnSnapshot,
    allowed: () => boolean
  ): Promise<void> {
    const stem = filename(slot),
      path = join(this.directory, `${stem}.json`),
      meta = join(this.directory, `${stem}-meta.json`)
    await mkdir(this.directory, { recursive: true })
    try {
      const body = JSON.stringify(snapshot.overlay)
      await writeFile(`${path}.tmp`, body)
      await writeFile(
        `${meta}.tmp`,
        JSON.stringify({
          endpoint,
          targetPatch,
          path: snapshot.path,
          etag: snapshot.etag,
          digest: digest(body)
        })
      )
      if (!allowed()) return
      await rename(`${path}.tmp`, path)
      if (!allowed()) return
      await rename(`${meta}.tmp`, meta)
    } finally {
      await Promise.all([path, meta].map((file) => rm(`${file}.tmp`, { force: true })))
    }
  }
  async remove(slot: SnapshotSlot): Promise<void> {
    const stem = filename(slot)
    await Promise.all(
      [`${stem}.json`, `${stem}-meta.json`].map((name) =>
        rm(join(this.directory, name), { force: true })
      )
    )
  }
  async clear(): Promise<void> {
    await Promise.all(
      (['legacy', 'primary', 'fallback'] as const)
        .flatMap((slot) => {
          const stem = filename(slot)
          return [`${stem}.json`, `${stem}-meta.json`].flatMap((name) => [name, `${name}.tmp`])
        })
        .map((name) => rm(join(this.directory, name), { force: true }))
    )
  }
}
