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
export class CnStatsState {
  value: ContributionState = {
    installId: '',
    uploadedHashes: [],
    lastPreviewMatch: null,
    totalContributedMatches: 0
  }
  private queue: Promise<void> = Promise.resolve()
  constructor(private location: string | (() => string)) {}
  private get path(): string {
    return typeof this.location === 'function' ? this.location() : this.location
  }
  async load(): Promise<void> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, 'utf-8'))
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
    } catch {
      /* Missing or invalid local state is an empty contribution history. */
    }
  }
  ensureInstallId(): void {
    if (!this.value.installId) this.value.installId = randomUUID()
  }
  save(): Promise<void> {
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
    this.value = {
      installId: '',
      uploadedHashes: [],
      lastPreviewMatch: null,
      totalContributedMatches: 0
    }
    await Promise.all([this.path, `${this.path}.tmp`].map((path) => rm(path, { force: true })))
  }
}
