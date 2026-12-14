import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdtemp, open, rename, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip, gzipSync } from 'node:zlib'
import type { Overlay, OverlaySummary } from './types.ts'

export type OverlayMetadata = Pick<Overlay, 'schemaVersion' | 'patch' | 'generatedAt' | 'matchesCount' | 'playerSamples'>
export type OverlayData = Omit<Overlay, keyof OverlayMetadata>
const sections: Array<keyof OverlayData> = ['heroes', 'heroAugments', 'heroAugmentStages', 'heroAugmentCombos',
  'heroAugmentItems', 'styleAugmentItems', 'heroBoots', 'heroItems', 'heroSpells', 'coreBuilds']

/** Keep per-hero fragments and one bounded style table; assemble the wire contract on disk. */
export async function writeOverlay(path: string, meta: OverlayMetadata, chunks: AsyncIterable<OverlayData>,
  cancelled: () => boolean): Promise<OverlaySummary> {
  const summaryPath = join(dirname(path), 'summary.json')
  const summary: OverlaySummary = { ...meta, coveredHeroes: 0, qualifiedAugmentStages: 0,
    qualifiedAugmentCombos: 0, qualifiedAugmentItems: 0 }
  const temporary = await mkdtemp(`${path}.work-`)
  const handles = new Map<keyof OverlayData, FileHandle>()
  const written = new Set<keyof OverlayData>()
  let output: FileHandle | null = null
  try {
    for (const section of sections) handles.set(section, await open(join(temporary, section), 'w', 0o600))
    for await (const chunk of chunks) {
      if (cancelled()) throw new Error('Aggregation cancelled')
      // Scalar counters only: no cross-hero maps or second materialization of the overlay.
      for (const [games] of Object.values(chunk.heroes)) if (games > 0) summary.coveredHeroes++
      for (const stages of Object.values(chunk.heroAugmentStages)) for (const rows of Object.values(stages)) {
        for (const [, games] of rows) if (games >= 30) summary.qualifiedAugmentStages++
      }
      for (const rows of Object.values(chunk.heroAugmentCombos)) {
        for (const row of rows) if (row.games >= 20) summary.qualifiedAugmentCombos++
      }
      for (const augments of Object.values(chunk.heroAugmentItems ?? {})) for (const rows of Object.values(augments)) {
        for (const [, games] of rows) if (games >= 5) summary.qualifiedAugmentItems++
      }
      for (const section of sections) for (const [hero, rows] of Object.entries(chunk[section] ?? {})) {
        await handles.get(section)!.writeFile(`${written.has(section) ? ',' : ''}${JSON.stringify(hero)}:${JSON.stringify(rows)}`)
        written.add(section)
      }
    }
    for (const handle of handles.values()) await handle.close()
    handles.clear()
    output = await open(`${path}.tmp`, 'w', 0o600)
    await output.writeFile(JSON.stringify(meta).slice(0, -1))
    for (const section of sections) {
      await output.writeFile(`,${JSON.stringify(section)}:{`)
      for await (const bytes of createReadStream(join(temporary, section))) await output.writeFile(bytes)
      await output.writeFile('}')
    }
    await output.writeFile('}')
    await output.close(); output = null
    await pipeline(createReadStream(`${path}.tmp`), createGzip(), createWriteStream(`${path}.gz.tmp`, { mode: 0o600 }))
    // v1.0.3 uses an exact schema. Publish an independently streamed legacy representation.
    output = await open(`${path}.legacy.tmp`, 'w', 0o600)
    await output.writeFile(JSON.stringify(meta).slice(0, -1))
    for (const section of sections.filter(key => key !== 'styleAugmentItems')) {
      await output.writeFile(`,${JSON.stringify(section)}:{`)
      for await (const bytes of createReadStream(join(temporary, section))) await output.writeFile(bytes)
      await output.writeFile('}')
    }
    await output.writeFile('}')
    await output.close(); output = null
    await pipeline(createReadStream(`${path}.legacy.tmp`), createGzip(), createWriteStream(`${path}.legacy.gz.tmp`, { mode: 0o600 }))
    const summaryBytes = Buffer.from(JSON.stringify(summary))
    await writeFile(`${summaryPath}.tmp`, summaryBytes, { mode: 0o600 })
    await writeFile(`${summaryPath}.gz.tmp`, gzipSync(summaryBytes), { mode: 0o600 })
    if (cancelled()) throw new Error('Aggregation cancelled')
    await rename(`${path}.legacy.gz.tmp`, `${path}.legacy.gz`)
    await rename(`${path}.legacy.tmp`, `${path}.legacy`)
    await rename(`${path}.gz.tmp`, `${path}.gz`)
    await rename(`${path}.tmp`, path)
    await rename(`${summaryPath}.gz.tmp`, `${summaryPath}.gz`)
    await rename(`${summaryPath}.tmp`, summaryPath)
    return summary
  } finally {
    await output?.close()
    await Promise.all([...handles.values()].map(handle => handle.close()))
    await rm(temporary, { recursive: true, force: true })
    await Promise.all([path, `${path}.legacy`, summaryPath].flatMap(file => [file + '.tmp', file + '.gz.tmp'])
      .map(file => rm(file, { force: true })))
  }
}

export async function writeIndex(path: string, index: { schemaVersion: 1; generatedAt: string; activePatch: string;
  latestPatch: string; totalMatchesCount: number; patches: Array<Omit<OverlaySummary, 'schemaVersion'>> },
  cancelled: () => boolean): Promise<void> {
  const bytes = Buffer.from(JSON.stringify(index))
  try {
    await writeFile(`${path}.tmp`, bytes, { mode: 0o600 })
    await writeFile(`${path}.gz.tmp`, gzipSync(bytes), { mode: 0o600 })
    if (cancelled()) throw new Error('Aggregation cancelled')
    await rename(`${path}.gz.tmp`, `${path}.gz`)
    await rename(`${path}.tmp`, path)
  } finally {
    await Promise.all(['.tmp', '.gz.tmp'].map(suffix => rm(`${path}${suffix}`, { force: true })))
  }
}

export async function publishLatest(source: string, destination: string): Promise<void> {
  const suffixes = source.endsWith('cn-overlay.json')
    ? ['.legacy.gz', '.legacy', '.gz', '']
    : ['.gz', '']
  for (const suffix of suffixes) {
    await copyFile(`${source}${suffix}`, `${destination}${suffix}.tmp`)
    await rename(`${destination}${suffix}.tmp`, `${destination}${suffix}`)
  }
}
