import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { cnRecord, parseSanitizedMatch } from '@shared/cnStatsSchema'
import type { SanitizedMayhemMatch } from '@shared/cnStatsTypes'

interface ContributionState {
  installId: string
  uploadedHashes: string[]
  lastPreviewMatch: SanitizedMayhemMatch | null
  totalContributedMatches: number
}
export const isCnInstallId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)

const SAFE_FS_ERROR_CODES = new Set([
  'EACCES',
  'EPERM',
  'ENOSPC',
  'EBUSY',
  'EROFS',
  'ENOENT',
  'EIO'
])

function safeFsCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? (error as { code?: unknown }).code : null
  return typeof code === 'string' && SAFE_FS_ERROR_CODES.has(code) ? code : 'unknown'
}

export class CnStatsState {
  value: ContributionState = {
    installId: '',
    uploadedHashes: [],
    lastPreviewMatch: null,
    totalContributedMatches: 0
  }
  private queue: Promise<void> = Promise.resolve()
  /** True when the last load() hit a transient FS error (not ENOENT); blocks destructive overwrites. */
  private readBlocked = false

  constructor(
    private location: string | (() => string),
    private log?: (message: string) => void
  ) {}

  private get path(): string {
    return typeof this.location === 'function' ? this.location() : this.location
  }

  get isReadBlocked(): boolean {
    return this.readBlocked
  }

  /** Strip delivery-only decisionPath before persisting or publishing via preview IPC. */
  setPreview(match: SanitizedMayhemMatch): void {
    this.value.lastPreviewMatch = {
      ...match,
      participants: match.participants.map(({ decisionPath: _path, ...player }) => player)
    }
  }

  async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.path, 'utf-8')
      this.readBlocked = false
    } catch (error) {
      const code = safeFsCode(error)
      if (code === 'ENOENT') {
        this.readBlocked = false
        return
      }
      // Transient FS failure (e.g. EBUSY/EACCES): preserve disk file and block overwrites until reloaded.
      this.readBlocked = true
      this.log?.('state-read-failed ' + code)
      return
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return
    }
    if (!cnRecord(raw)) return
    this.value = {
      installId: isCnInstallId(raw.installId) ? raw.installId : '',
      uploadedHashes: Array.isArray(raw.uploadedHashes)
        ? [
            ...new Set(
              raw.uploadedHashes.filter(
                (v): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
              )
            )
          ].slice(-200)
        : [],
      lastPreviewMatch: parseSanitizedMatch(raw.lastPreviewMatch),
      totalContributedMatches:
        typeof raw.totalContributedMatches === 'number' &&
        Number.isSafeInteger(raw.totalContributedMatches) &&
        raw.totalContributedMatches >= 0
          ? raw.totalContributedMatches
          : 0
    }
    const preview = raw.lastPreviewMatch
    if (
      cnRecord(preview) &&
      Array.isArray(preview.participants) &&
      preview.participants.some((p) => cnRecord(p) && Object.hasOwn(p, 'decisionPath'))
    ) {
      try {
        await this.save()
      } catch (error) {
        this.log?.('preview-cleanup-failed ' + safeFsCode(error))
      }
    }
  }

  ensureInstallId(): void {
    if (!this.value.installId) this.value.installId = randomUUID()
  }

  save(): Promise<void> {
    if (this.readBlocked) return Promise.resolve()
    const preview = this.value.lastPreviewMatch
    if (preview?.participants.some((p) => p.decisionPath)) this.setPreview(preview)
    const json = JSON.stringify(this.value)
    const task = this.queue.then(async () => {
      await mkdir(dirname(this.path), { recursive: true })
      await writeFile(`${this.path}.tmp`, json, { mode: 0o600 })
      await rename(`${this.path}.tmp`, this.path)
    })
    this.queue = task.catch(() => {})
    return task
  }

  async clear(): Promise<void> {
    await this.queue
    this.readBlocked = false
    this.value = {
      installId: '',
      uploadedHashes: [],
      lastPreviewMatch: null,
      totalContributedMatches: 0
    }
    await Promise.all([this.path, `${this.path}.tmp`].map((path) => rm(path, { force: true })))
  }
}
