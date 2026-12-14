import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { parseSeedBundle } from '@shared/seedBundleSchema'
import type { DatasetMetadata, DatasetOption, SeedBundle } from '@shared/types'
import { CnOverlayCoordinator } from './cnOverlayCoordinator'
import { getCachedBundleBytes, readBundledFromDisk, writeCachedBundle } from './datasetCache'
import { restoreBoundItemEvidence } from './boundItemMigration'
import { fetchDatasetPayload, remoteExtensions, type RemoteLatestManifest, type RemoteIndexManifest } from './remoteDataset'
import {
  isSafeDatasetPath,
  materializeDatasetTables,
  MIRROR_BASES,
  resolveCachedBundlePath,
  sha256Hex
} from './syncHelpers'

export { isSafeDatasetPath }

export class DataSyncService {
  private bundle: SeedBundle | null = null
  private cnStats = new CnOverlayCoordinator(bundle => { this.bundle = bundle })
  private opQueue: Promise<void> = Promise.resolve()
  private syncController = new AbortController()

  configureCnStats(options: Parameters<CnOverlayCoordinator['configure']>[0]): void { this.cnStats.configure(options) }
  getCnOverlayStatus() { return this.cnStats.status() }
  suspendCnStats(): void { this.cnStats.suspend(); this.syncController.abort() }
  cnPreferencesChanged(): Promise<void> { return this.cnStats.preferencesChanged() }
  refreshCnStats(): Promise<void> { return this.cnStats.refresh() }

  private fetchRemote(url: string, init: RequestInit): Promise<Response> {
    if (!this.cnStats.canSync()) return Promise.reject(new Error('对局期间暂停数据同步'))
    if (this.syncController.signal.aborted) this.syncController = new AbortController()
    return fetch(url, { ...init, signal: AbortSignal.any([
      this.syncController.signal, ...(init.signal ? [init.signal] : [])
    ]) })
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn)
    this.opQueue = next.then(() => {}, () => {})
    return next
  }

  async init(): Promise<SeedBundle> {
    const cachedPath = resolveCachedBundlePath()
    const bundled = await readBundledFromDisk()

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

    await this.cnStats.applyBase(this.bundle)
    return this.bundle!
  }

  getBundle(): SeedBundle {
    if (!this.bundle) throw new Error('DataSyncService 尚未初始化')
    return this.bundle
  }

  getSeedBundle(): SeedBundle { return this.cnStats.getSeedBundle() ?? this.getBundle() }

  getMeta(): DatasetMetadata {
    return this.getBundle().meta
  }

  getCachedBundleBytes(): Promise<number> { return getCachedBundleBytes() }

  async clearCachedBundle(): Promise<DatasetMetadata> {
    return this.enqueue(async () => {
      const cachedPath = resolveCachedBundlePath()
      if (existsSync(cachedPath)) {
        await rm(cachedPath, { force: true }).catch(() => {})
      }
      const bundled = await readBundledFromDisk()
      if (bundled) this.bundle = bundled
      await this.cnStats.clear(this.getBundle())
      return this.getMeta()
    })
  }

  private async pickMirror(): Promise<{ source: 'mirror' | 'github'; baseUrl: string } | null> {
    for (const candidate of MIRROR_BASES) {
      try {
        const res = await this.fetchRemote(`${candidate.baseUrl}/latest.json`, {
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
      if (!this.cnStats.canSync()) return { ok: false, meta: current.meta, message: '对局期间暂停数据同步，继续使用当前离线数据' }
      if (!isSafeDatasetPath(datasetPath)) {
        return { ok: false, meta: current.meta, message: '非法的数据集路径' }
      }
      const reqBand: 'all' | 'high' = band === 'high' ? 'high' : 'all'
      const diskBundled = await readBundledFromDisk()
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
        const restored: SeedBundle = {
          ...diskBundled,
          meta: {
            ...diskBundled.meta,
            availableDatasets: current.meta.availableDatasets?.length
              ? current.meta.availableDatasets
              : diskBundled.meta.availableDatasets
          }
        }
        await writeCachedBundle(restored)
        this.bundle = restored
        await this.cnStats.applyBase(this.bundle)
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
        const res = await this.fetchRemote(`${mirror.baseUrl}/${relPath}`, {
          signal: AbortSignal.timeout(25000)
        })
        if (allowMissing && res.status === 404) {
          missingTables.push(relPath.split('/').at(-1) || relPath)
          return {} as T
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${relPath}`)
        return (await res.json()) as T
      }

      const raw = await fetchDatasetPayload(fetchJson, datasetPath, subPrefix)
      const refBundle = diskBundled || current
      const tables = await materializeDatasetTables(refBundle, raw)
      const extensions = await remoteExtensions(refBundle, targetOption?.patch ?? refBundle.meta.patch,
        targetOption?.mode ?? 'normal', effectiveBand, raw, tables)

      const validated = parseSeedBundle({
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
        ...tables, ...extensions
      })
      if (!validated) throw new Error('目标数据集结构校验失败')
      await writeCachedBundle(validated)
      this.bundle = validated
      await this.cnStats.applyBase(this.bundle)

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
      void this.refreshCnStats()
      const current = this.getBundle()
      if (!this.cnStats.canSync()) return { updated: false, meta: current.meta, message: '对局期间暂停数据同步，继续使用当前离线数据' }
      const chosenMirror = await this.pickMirror()
      if (!chosenMirror) {
        return {
          updated: false,
          meta: current.meta,
          message: '当前离线或镜像暂不可达，已继续使用内置离线包'
        }
      }

      const [latestJson, indexJson] = await Promise.all([
        this.fetchRemote(`${chosenMirror.baseUrl}/latest.json`, { signal: AbortSignal.timeout(10000) }).then(
          async (r) => {
            if (!r.ok) throw new Error(`拉取 latest.json 失败: HTTP ${r.status}`)
            return (await r.json()) as RemoteLatestManifest
          }
        ),
        this.fetchRemote(`${chosenMirror.baseUrl}/index.json`, { signal: AbortSignal.timeout(10000) })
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
          this.cnStats.updateMeta(this.bundle.meta)
        }
        return {
          updated: false,
          meta: this.getMeta(),
          message: `已是最新统计版本（${latestJson.patch} · 序号 #${latestJson.seq}）`
        }
      }

      const fetchVerifiedJson = async <T>(relPath: string, optional = false): Promise<T> => {
        const fileName = relPath.slice(latestJson.path.length + 1)
        const res = await this.fetchRemote(`${chosenMirror.baseUrl}/${latestJson.path}/${fileName}`, {
          signal: AbortSignal.timeout(25000)
        })
        if (optional && res.status === 404) return {} as T
        if (!res.ok) throw new Error(`拉取 ${fileName} 失败: HTTP ${res.status}`)
        const buf = Buffer.from(await res.arrayBuffer())
        const expectedSha = latestJson.files?.[fileName]?.sha256
        if (expectedSha && sha256Hex(buf) !== expectedSha) {
          throw new Error(`${fileName} SHA-256 校验不一致`)
        }
        return JSON.parse(buf.toString('utf-8')) as T
      }

      const raw = await fetchDatasetPayload(fetchVerifiedJson, latestJson.path, latestJson.path)
      const refBundle = (await readBundledFromDisk()) || current
      const tables = await materializeDatasetTables(refBundle, raw)
      const extensions = await remoteExtensions(refBundle, latestJson.patch, latestJson.mode, 'all', raw, tables)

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
        ...tables, ...extensions
      })
      if (!updatedBundle) throw new Error('远程数据集结构校验失败')

      await writeCachedBundle(updatedBundle)
      this.bundle = updatedBundle
      await this.cnStats.applyBase(this.bundle)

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
