import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdtemp, open, rename, rm, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import type { Overlay } from './types.ts'

export type OverlayMetadata = Pick<Overlay, 'schemaVersion' | 'patch' | 'generatedAt' | 'matchesCount' | 'playerSamples'>
export type OverlayData = Omit<Overlay, keyof OverlayMetadata>
const sections: Array<keyof OverlayData> = ['heroes', 'heroAugments', 'heroAugmentStages', 'heroAugmentCombos',
  'heroAugmentItems', 'heroBoots', 'heroItems', 'heroSpells', 'coreBuilds']

/** Keep a single hero in memory; assemble the wire contract from bounded on-disk fragments. */
export async function writeOverlay(path: string, meta: OverlayMetadata, chunks: AsyncIterable<OverlayData>,
  cancelled: () => boolean): Promise<void> {
  const temporary = await mkdtemp(`${path}.work-`)
  const handles = new Map<keyof OverlayData, FileHandle>()
  const written = new Set<keyof OverlayData>()
  let output: FileHandle | null = null
  try {
    for (const section of sections) handles.set(section, await open(join(temporary, section), 'w', 0o600))
    for await (const chunk of chunks) {
      if (cancelled()) throw new Error('Aggregation cancelled')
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
    if (cancelled()) throw new Error('Aggregation cancelled')
    await rename(`${path}.gz.tmp`, `${path}.gz`)
    await rename(`${path}.tmp`, path)
  } finally {
    await output?.close()
    await Promise.all([...handles.values()].map(handle => handle.close()))
    await rm(temporary, { recursive: true, force: true })
    await Promise.all([`${path}.tmp`, `${path}.gz.tmp`].map(file => rm(file, { force: true })))
  }
}

export async function publishLatest(source: string, destination: string): Promise<void> {
  for (const suffix of ['.gz', '']) {
    await copyFile(`${source}${suffix}`, `${destination}${suffix}.tmp`)
    await rename(`${destination}${suffix}.tmp`, `${destination}${suffix}`)
  }
}
