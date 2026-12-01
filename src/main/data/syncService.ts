import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseSeedBundle } from '@shared/seedBundleSchema'
import type { DatasetMetadata, DatasetOption, SeedBundle } from '@shared/types'
import { restoreBoundItemEvidence } from './boundItemMigration'
import type { RawAugmentRow, RawCoreBuildRow, RawHeroRow } from './catalogSelfHeal'
import type { RawHeroAugmentItems, RawHeroItems, RawHeroSpells } from './recommendationTables'
import {
  isSafeDatasetPath,
  materializeDatasetTables,
  MIRROR_BASES,
  resolveBundledSeedPath,
  resolveCachedBundlePath,
  sha256Hex
} from './syncHelpers'

export { isSafeDatasetPath }

interface RemoteLatestManifest {
  patch: string
  mode: string
  mode_label?: string
  bands?: boolean
  seq: number
  matches: number
  snapshot_at: string
  path: string
  files?: Record<string, { sha256: string; size: number }>
}

interface RemoteIndexManifest {
  datasets?: Array<{
    patch: string
    mode: string
    mode_label?: string
    path: string
    bands?: boolean
    matches?: number
    matches_detail?: { valid?: number }
    snapshot_at?: string
    files?: Record<string, { sha256: string; size: number }>
  }>
}

export class DataSyncService {
  private bundle: SeedBundle | null = null
  private opQueue: Promise<void> = Promise.resolve()

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn)
    this.opQueue = next.then(() => {}, () => {})
    return next
  }

  private async readBundledFromDisk(): Promise<SeedBundle | null> {
    const bundledPath = resolveBundledSeedPath()
    if (!existsSync(bundledPath)) return null
    try {
      return parseSeedBundle(JSON.parse(await readFile(bundledPath, 'utf-8')))
    } catch (err) {
      console.warn('[DataSync] Failed to parse bundled seed:', err)
      return null
    }
  }

  async init(): Promise<SeedBundle> {
    const cachedPath = resolveCachedBundlePath()
    const bundled = await this.readBundledFromDisk()

    let cached: SeedBundle | null = null
    if (existsSync(cachedPath)) {
      try {
        cached = parseSeedBundle(JSON.parse(await readFile(cachedPath, 'utf-8')))
      } catch (err) {
        console.warn('[DataSync] Failed to parse cached seed:', err)
      }
    }

    if (cached && (!bundled || cached.meta.seq >= bundled.meta.seq)) {
      this.bundle = {
        ...restoreBoundItemEvidence(cached, bundled),
        meta: { ...cached.meta, fromSource: 'cache' }
      }
    } else if (bundled) {
      this.bundle = bundled
    } else {
      throw new Error('未找到内置种子数据包，请先执行 pnpm fetch-seed')
    }

    return this.bundle
  }

  getBundle(): SeedBundle {
    if (!this.bundle) throw new Error('DataSyncService 尚未初始化')
    return this.bundle
  }

  getMeta(): DatasetMetadata {
    return this.getBundle().meta
  }

  async getCachedBundleBytes(): Promise<number> {
    const cachedPath = resolveCachedBundlePath()
    if (!existsSync(cachedPath)) return 0
    const st = await stat(cachedPath).catch(() => null)
    return st?.size ?? 0
  }

  async clearCachedBundle(): Promise<DatasetMetadata> {
    return this.enqueue(async () => {
      const cachedPath = resolveCachedBundlePath()
      if (existsSync(cachedPath)) {
        await rm(cachedPath, { force: true }).catch(() => {})
      }
      const bundled = await this.readBundledFromDisk()
      if (bundled) this.bundle = bundled
      return this.getMeta()
    })
  }

  private async pickMirror(): Promise<{ source: 'mirror' | 'github'; baseUrl: string } | null> {
    for (const candidate of MIRROR_BASES) {
      try {
        const res = await fetch(`${candidate.baseUrl}/latest.json`, {
          signal: AbortSignal.timeout(8000),
          headers: { 'Cache-Control': 'no-cache' }
        })
        if (res.ok) return candidate
      } catch {
        // try next
      }
    }
    return null
  }

  async switchDataset(
    datasetPath: string,
    band: 'all' | 'high' = 'all'
  ): Promise<{ ok: boolean; meta: DatasetMetadata; message: string }> {
    return this.enqueue(async () => {
      const current = this.getBundle()
      if (!isSafeDatasetPath(datasetPath)) {
        return { ok: false, meta: current.meta, message: '非法的数据集路径' }
      }
      const reqBand: 'all' | 'high' = band === 'high' ? 'high' : 'all'
      const diskBundled = await this.readBundledFromDisk()
      const bundledPath = diskBundled
        ? `patches/${diskBundled.meta.patch}/${diskBundled.meta.mode}`
        : null
      const targetOption = (current.meta.availableDatasets || []).find((d) => d.path === datasetPath)

      if (!targetOption && datasetPath !== bundledPath) {
        return { ok: false, meta: current.meta, message: '目标数据集不在可用列表中' }
      }

      if (
        diskBundled &&
        datasetPath === bundledPath &&
        reqBand === 'all' &&
        diskBundled.meta.seq >= current.meta.seq
      ) {
        this.bundle = {
          ...diskBundled,
          meta: {
            ...diskBundled.meta,
            availableDatasets: current.meta.availableDatasets?.length
              ? current.meta.availableDatasets
              : diskBundled.meta.availableDatasets
          }
        }
        return {
          ok: true,
          meta: this.bundle.meta,
          message: `已切换至 ${this.bundle.meta.patch} · ${this.bundle.meta.modeLabel}（全体样本）`
        }
      }

      const mirror = await this.pickMirror()
      if (!mirror) {
        return {
          ok: false,
          meta: current.meta,
          message: '当前离线无法拉取其他规则/分段数据集，保持当前离线数据包'
        }
      }

      const effectiveBand = reqBand === 'high' && targetOption?.bandsAvailable ? 'high' : 'all'
      const subPrefix = effectiveBand === 'high' ? `${datasetPath}/bands/high` : datasetPath

      const missingTables: string[] = []
      const fetchJson = async <T>(relPath: string, allowMissing = false): Promise<T> => {
        const res = await fetch(`${mirror.baseUrl}/${relPath}`, {
          signal: AbortSignal.timeout(25000)
        })
        if (allowMissing && res.status === 404) {
          missingTables.push(relPath.split('/').at(-1) || relPath)
          return {} as T
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${relPath}`)
        return (await res.json()) as T
      }

      const [rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds,
        rawHeroItems, rawHeroAugmentItems, rawHeroSpells] = await Promise.all([
        fetchJson<Record<string, RawHeroRow>>(`${subPrefix}/heroes.json`),
        fetchJson<Record<string, RawAugmentRow>>(`${datasetPath}/augments.json`),
        fetchJson<Record<string, Record<string, { games: number; wins: number; low_sample?: boolean }>>>(
          `${subPrefix}/hero_augments.json`
        ),
        // A missing cohort table must never silently fall back to a different cohort.
        fetchJson<Record<string, RawCoreBuildRow[]>>(`${subPrefix}/core_builds.json`, true),
        fetchJson<RawHeroItems>(`${subPrefix}/hero_items.json`, true),
        fetchJson<RawHeroAugmentItems>(`${subPrefix}/hero_augment_items.json`, true),
        fetchJson<RawHeroSpells>(`${subPrefix}/hero_spells.json`, true)
      ])

      const refBundle = diskBundled || current
      const tables = await materializeDatasetTables(refBundle, {
        rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds,
        rawHeroItems, rawHeroAugmentItems, rawHeroSpells
      })

      const validated = parseSeedBundle({
        ...refBundle,
        meta: {
          ...refBundle.meta,
          availableDatasets: current.meta.availableDatasets,
          patch: targetOption?.patch || refBundle.meta.patch,
          mode: targetOption?.mode || 'normal',
          modeLabel: targetOption?.modeLabel || '常规',
          activeBand: effectiveBand,
          bandsAvailable: Boolean(targetOption?.bandsAvailable),
          matchesValid: targetOption?.matchesValid || refBundle.meta.matchesValid,
          snapshotAt: targetOption?.snapshotAt || refBundle.meta.snapshotAt,
          syncedAt: new Date().toISOString(),
          fromSource: mirror.source
        },
        ...tables
      })
      if (!validated) throw new Error('目标数据集结构校验失败')
      this.bundle = validated

      return {
        ok: true,
        meta: this.bundle.meta,
        message: `已切换至 ${this.bundle.meta.patch} · ${this.bundle.meta.modeLabel}（${
          effectiveBand === 'high' ? '前 5% 高玩分段' : '全体样本'
        }）${missingTables.length > 0 ? `；目标口径缺少 ${missingTables.sort().join('、')}，相关统计已留空` : ''}`
      }
    })
  }

  async checkAndSync(force = false): Promise<{
    updated: boolean
    meta: DatasetMetadata
    message: string
  }> {
    return this.enqueue(async () => {
      const current = this.getBundle()
      const chosenMirror = await this.pickMirror()
      if (!chosenMirror) {
        return {
          updated: false,
          meta: current.meta,
          message: '当前离线或镜像暂不可达，已继续使用内置离线包'
        }
      }

      const [latestJson, indexJson] = await Promise.all([
        fetch(`${chosenMirror.baseUrl}/latest.json`, { signal: AbortSignal.timeout(10000) }).then(
          async (r) => {
            if (!r.ok) throw new Error(`拉取 latest.json 失败: HTTP ${r.status}`)
            return (await r.json()) as RemoteLatestManifest
          }
        ),
        fetch(`${chosenMirror.baseUrl}/index.json`, { signal: AbortSignal.timeout(10000) })
          .then((r) => (r.ok ? (r.json() as Promise<RemoteIndexManifest>) : { datasets: [] }))
          .catch(() => ({ datasets: [] } as RemoteIndexManifest))
      ])

      if (!isSafeDatasetPath(latestJson?.path)) {
        throw new Error('远程数据集路径非法')
      }

      const availableDatasets: DatasetOption[] = (indexJson.datasets || [])
        .filter((ds) => isSafeDatasetPath(ds.path))
        .slice(0, 4)
        .map((ds) => ({
          id: `${ds.patch}-${ds.mode}`,
          patch: ds.patch,
          mode: ds.mode,
          modeLabel: ds.mode_label || (ds.mode === 'normal' ? '常规' : ds.mode),
          path: ds.path,
          bandsAvailable: Boolean(ds.bands),
          activeBand: 'all',
          matchesValid: ds.matches_detail?.valid || ds.matches || 0,
          snapshotAt: ds.snapshot_at
        }))

      if (!force && latestJson.seq <= current.meta.seq) {
        const latestCurrent = this.getBundle()
        if (availableDatasets.length > 0) {
          this.bundle = {
            ...latestCurrent,
            meta: { ...latestCurrent.meta, availableDatasets }
          }
        }
        return {
          updated: false,
          meta: this.getMeta(),
          message: `已是最新统计版本（${latestJson.patch} · 序号 #${latestJson.seq}）`
        }
      }

      const fetchVerifiedJson = async <T>(fileName: string): Promise<T> => {
        const res = await fetch(`${chosenMirror.baseUrl}/${latestJson.path}/${fileName}`, {
          signal: AbortSignal.timeout(25000)
        })
        if (!res.ok) throw new Error(`拉取 ${fileName} 失败: HTTP ${res.status}`)
        const buf = Buffer.from(await res.arrayBuffer())
        const expectedSha = latestJson.files?.[fileName]?.sha256
        if (expectedSha && sha256Hex(buf) !== expectedSha) {
          throw new Error(`${fileName} SHA-256 校验不一致`)
        }
        return JSON.parse(buf.toString('utf-8')) as T
      }

      const [rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds,
        rawHeroItems, rawHeroAugmentItems, rawHeroSpells] = await Promise.all([
        fetchVerifiedJson<Record<string, RawHeroRow>>('heroes.json'),
        fetchVerifiedJson<Record<string, RawAugmentRow>>('augments.json'),
        fetchVerifiedJson<Record<string, Record<string, { games: number; wins: number; low_sample?: boolean }>>>(
          'hero_augments.json'
        ),
        fetchVerifiedJson<Record<string, RawCoreBuildRow[]>>('core_builds.json'),
        fetchVerifiedJson<RawHeroItems>('hero_items.json'),
        fetchVerifiedJson<RawHeroAugmentItems>('hero_augment_items.json'),
        fetchVerifiedJson<RawHeroSpells>('hero_spells.json')
      ])

      const refBundle = (await this.readBundledFromDisk()) || current
      const tables = await materializeDatasetTables(refBundle, {
        rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds,
        rawHeroItems, rawHeroAugmentItems, rawHeroSpells
      })

      const updatedBundle = parseSeedBundle({
        meta: {
          patch: latestJson.patch,
          mode: latestJson.mode,
          modeLabel: latestJson.mode_label || '常规',
          activeBand: 'all',
          bandsAvailable: Boolean(latestJson.bands),
          seq: latestJson.seq,
          matchesValid: latestJson.matches,
          snapshotAt: latestJson.snapshot_at,
          sourceRepo: 'https://github.com/czgreat/aramhex-data',
          license: 'CC BY-NC 4.0',
          syncedAt: new Date().toISOString(),
          fromSource: chosenMirror.source,
          availableDatasets:
            availableDatasets.length > 0 ? availableDatasets : current.meta.availableDatasets
        },
        ...tables
      })
      if (!updatedBundle) throw new Error('远程数据集结构校验失败')

      const cachePath = resolveCachedBundlePath()
      const tmpPath = `${cachePath}.tmp`
      await mkdir(dirname(cachePath), { recursive: true })
      await writeFile(tmpPath, JSON.stringify(updatedBundle), 'utf-8')
      await rename(tmpPath, cachePath)
      this.bundle = updatedBundle

      return {
        updated: true,
        meta: updatedBundle.meta,
        message: `已同步最新 ${updatedBundle.meta.patch} 版本国服统计（${(
          updatedBundle.meta.matchesValid / 10000
        ).toFixed(0)}万场有效对局）`
      }
    })
  }
}
