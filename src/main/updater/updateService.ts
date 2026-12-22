import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join, posix, win32 as pathWin } from 'node:path'
import { app, shell } from 'electron'
import type { AppUpdateState, UpdateChannel } from '@shared/types'
import { isValidUpdateAsset, publishedSha256 } from './updateIntegrity'
import { downloadVerifiedFile } from './updateDownload'
import { DEFAULT_CN_STATS_ENDPOINT } from '@shared/cnStatsEndpoint'
import { buildMirrorDownloadUrls } from './updateMirror'
import { orderUpdateDownloadSources, updateDownloadSourceLabel } from './updateSources'
import { fetchLatestRelease, RELEASES_PAGE_URL } from './updateRelease'
import {
  compareSemver,
  isSafeReleaseAssetName,
  normalizeVersion,
  sanitizeReleasePageUrl,
  selectMatchingReleaseAsset,
  type GithubReleaseAsset
} from './changelogFallback'

export { compareSemver, normalizeVersion, selectMatchingReleaseAsset }

/** NSIS flags for unattended in-place upgrade that gracefully closes, installs, and relaunches. */
export const SETUP_INSTALLER_ARGS = ['--updated', '/S', '--force-run'] as const

function updatePathApi(value: string): typeof pathWin {
  return pathWin.isAbsolute(value) && !posix.isAbsolute(value) ? pathWin : posix
}

function normalizedUpdatePath(value: string): string {
  return updatePathApi(value).resolve(value).replace(/\\/g, '/').toLowerCase()
}

function resolveUpdateAssetPath(
  updateDir: string,
  assetName: string,
  portableTarget?: string
): string | null {
  if (!isSafeReleaseAssetName(assetName)) return null
  const pathApi = updatePathApi(updateDir)
  const base = pathApi.resolve(updateDir)
  let target = pathApi.resolve(base, assetName)
  if (portableTarget && normalizedUpdatePath(target) === normalizedUpdatePath(portableTarget)) {
    const extension = pathApi.extname(assetName)
    target = pathApi.resolve(base, assetName.slice(0, -extension.length) + '-new' + extension)
  }
  const rel = pathApi.relative(base, target).replace(/\\/g, '/')
  return rel && rel !== '..' && !rel.startsWith('../') && !pathApi.isAbsolute(rel) ? target : null
}

function waitForInstallerSpawn(child: ChildProcess, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      child.removeListener('spawn', onSpawn)
      signal.removeEventListener('abort', onAbort)
    }
    const onSpawn = (): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const onAbort = (): void => {
      if (settled) return
      settled = true
      cleanup()
      try {
        child.kill()
      } catch {}
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      try {
        child.kill()
      } catch {}
      reject(new Error('Installer startup timed out'))
    }, 5000)
    child.once('spawn', onSpawn)
    // Keep this one-shot listener after success/timeout too, so a late error is never unhandled.
    child.once('error', (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    })
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
}

async function waitUnlessAborted<Result>(
  task: Promise<Result>,
  signal: AbortSignal
): Promise<Result> {
  signal.throwIfAborted()
  let onAbort: (() => void) | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
      })
    ])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

export class AppUpdateService {
  private state: AppUpdateState
  private selectedAsset: GithubReleaseAsset | null = null
  private listeners = new Set<(state: AppUpdateState) => void>()
  private activeAbort: AbortController | null = null
  private activeCheckAbort: AbortController | null = null
  private activeDownload: Promise<AppUpdateState> | null = null
  private installerChild: ChildProcess | null = null
  private installerAbort: AbortController | null = null
  private channel: UpdateChannel = 'stable'
  private generation = 0
  private installing = false

  constructor(private readonly getMirrorEndpoint: () => string = () => DEFAULT_CN_STATS_ENDPOINT) {
    this.state = {
      phase: 'idle',
      currentVersion: typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.0',
      isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
      latestVersion: null,
      hasUpdate: false,
      releaseNotes: '',
      publishedAt: null,
      releasePageUrl: RELEASES_PAGE_URL,
      assetName: null,
      assetSize: 0,
      downloadPercent: 0,
      transferredBytes: 0,
      downloadedFilePath: null,
      checkedAt: null
    }
  }

  getState(): AppUpdateState {
    return { ...this.state }
  }

  async setChannel(channel: UpdateChannel, recheck = true): Promise<AppUpdateState> {
    if (channel === this.channel) return this.getState()
    this.channel = channel
    const generation = ++this.generation
    this.activeAbort?.abort()
    this.activeCheckAbort?.abort()
    this.installerAbort?.abort()
    if (!this.installerAbort && this.installerChild) {
      try {
        this.installerChild?.kill()
      } catch {}
      this.installerChild = null
      this.installing = false
    }
    this.selectedAsset = null
    this.updateState({
      phase: 'idle',
      latestVersion: null,
      hasUpdate: false,
      releaseNotes: '',
      publishedAt: null,
      releasePageUrl: RELEASES_PAGE_URL,
      assetName: null,
      assetSize: 0,
      hasVerifiedDigest: false,
      downloadPercent: 0,
      transferredBytes: 0,
      downloadSource: undefined,
      downloadBytesPerSecond: 0,
      downloadAttempt: 0,
      downloadedFilePath: null,
      errorMessage: undefined,
      checkedAt: null
    })
    await this.activeDownload
    return generation === this.generation && recheck ? this.checkForUpdates() : this.getState()
  }

  onStateChanged(listener: (state: AppUpdateState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private updateState(patch: Partial<AppUpdateState>): AppUpdateState {
    this.state = { ...this.state, ...patch }
    const snapshot = this.getState()
    for (const cb of this.listeners) {
      cb(snapshot)
    }
    return snapshot
  }

  private async pruneStaleTempInstallers(keepPath?: string | null): Promise<void> {
    if (typeof readdir !== 'function') return
    const tempDir = join(app.getPath('temp'), 'hexbuddy-updates')
    const keepNormalized = keepPath ? normalizedUpdatePath(keepPath) : null
    try {
      const entries = await readdir(tempDir)
      for (const name of entries) {
        if (!/^HexBuddy-(?:Setup|Portable)-.+\.exe(?:\.part)?$/i.test(name)) continue
        const fullPath = join(tempDir, name)
        if (keepNormalized && normalizedUpdatePath(fullPath) === keepNormalized) continue
        await rm(fullPath, { force: true }).catch(() => {})
      }
    } catch {}
  }

  private updateAssetPaths(assetName: string): string[] {
    const portableTarget = this.state.isPortable ? process.env.PORTABLE_EXECUTABLE_FILE : undefined
    const directories: string[] = []
    if (portableTarget) {
      directories.push(updatePathApi(portableTarget).dirname(portableTarget))
      try {
        directories.push(app.getPath('downloads'))
      } catch {}
    }
    directories.push(join(app.getPath('temp'), 'hexbuddy-updates'))
    return [
      ...new Set(
        directories
          .map((directory) => resolveUpdateAssetPath(directory, assetName, portableTarget))
          .filter((candidate): candidate is string => candidate !== null)
      )
    ]
  }

  async checkForUpdates(): Promise<AppUpdateState> {
    if (this.state.phase === 'checking' || this.state.phase === 'downloading') {
      return this.getState()
    }

    const generation = this.generation
    const controller = new AbortController()
    this.activeCheckAbort = controller
    this.updateState({
      phase: 'checking',
      errorMessage: undefined
    })

    try {
      const data = await fetchLatestRelease(
        this.getMirrorEndpoint(),
        `HexBuddy/${this.state.currentVersion}`,
        this.channel,
        controller.signal
      )
      if (generation !== this.generation) return this.getState()

      const latestVer = normalizeVersion(data.tag_name || '')
      if (!latestVer) {
        throw new Error('未解析到有效版本号')
      }

      const hasUpdate = compareSemver(latestVer, this.state.currentVersion) > 0
      const matchedAsset = selectMatchingReleaseAsset(data.assets || [], this.state.isPortable)

      let existingVerifiedPath: string | null = null
      if (hasUpdate && matchedAsset) {
        for (const candidatePath of this.updateAssetPaths(matchedAsset.name)) {
          if (await isValidUpdateAsset(candidatePath, matchedAsset)) {
            existingVerifiedPath = candidatePath
            break
          }
        }
      }
      if (generation !== this.generation) return this.getState()
      this.selectedAsset = matchedAsset
      if (!hasUpdate) {
        void this.pruneStaleTempInstallers(null)
      }

      return this.updateState({
        phase: existingVerifiedPath ? 'downloaded' : hasUpdate ? 'available' : 'up-to-date',
        latestVersion: latestVer,
        hasUpdate,
        releaseNotes: (data.body || '').trim(),
        publishedAt: data.published_at || null,
        releasePageUrl: sanitizeReleasePageUrl(data.html_url, RELEASES_PAGE_URL),
        assetName: matchedAsset?.name || null,
        assetSize: matchedAsset?.size || 0,
        hasVerifiedDigest: Boolean(matchedAsset && publishedSha256(matchedAsset.digest)),
        downloadPercent: existingVerifiedPath ? 100 : 0,
        transferredBytes: existingVerifiedPath ? matchedAsset?.size || 0 : 0,
        downloadSource: undefined,
        downloadBytesPerSecond: 0,
        downloadAttempt: 0,
        downloadedFilePath: existingVerifiedPath,
        errorMessage: undefined,
        checkedAt: Date.now()
      })
    } catch (err) {
      if (generation !== this.generation) return this.getState()
      return this.updateState({
        phase: 'error',
        errorMessage:
          err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')
            ? '连接 GitHub 检查更新超时，请稍后重试或前往发布页查看'
            : err instanceof Error
              ? err.message
              : '检查更新失败',
        checkedAt: Date.now()
      })
    } finally {
      if (this.activeCheckAbort === controller) this.activeCheckAbort = null
    }
  }

  async downloadUpdate(): Promise<AppUpdateState> {
    if (this.activeDownload) return this.getState()
    const controller = new AbortController()
    this.activeAbort = controller
    const task = this.performDownload(this.generation, controller)
    this.activeDownload = task
    try {
      return await task
    } finally {
      if (this.activeDownload === task) this.activeDownload = null
      if (this.activeAbort === controller) this.activeAbort = null
    }
  }

  private async performDownload(
    generation: number,
    controller: AbortController
  ): Promise<AppUpdateState> {
    if (this.state.phase === 'checking' || this.state.phase === 'downloading') {
      return this.getState()
    }
    if (!this.state.hasUpdate || !this.selectedAsset) {
      try {
        await waitUnlessAborted(this.checkForUpdates(), controller.signal)
      } catch (error) {
        if (generation !== this.generation) return this.getState()
        throw error
      }
    }
    if (generation !== this.generation) return this.getState()
    const asset = this.selectedAsset
    if (!this.state.hasUpdate || !asset) {
      return this.getState()
    }

    if (process.platform !== 'win32') {
      void Promise.resolve(
        shell.openExternal(sanitizeReleasePageUrl(this.state.releasePageUrl, RELEASES_PAGE_URL))
      ).catch(() => {})
      return this.getState()
    }

    const expectedSha256 = publishedSha256(asset.digest)
    if (!expectedSha256) {
      return this.updateState({
        phase: 'error',
        downloadedFilePath: null,
        errorMessage: '更新包缺少可信 SHA-256 摘要，已停用自动安装，请前往 GitHub 发布页手动下载'
      })
    }
    // Set the lock before filesystem awaits so simultaneous IPC calls cannot share a .part file.
    this.updateState({
      phase: 'downloading',
      downloadPercent: 0,
      transferredBytes: 0,
      downloadedFilePath: null,
      downloadSource: '正在选择下载节点',
      downloadBytesPerSecond: 0,
      downloadAttempt: 0,
      errorMessage: undefined
    })

    let partPath: string | null = null
    try {
      const candidates = this.updateAssetPaths(asset.name)
      if (candidates.length === 0) {
        return this.updateState({ phase: 'error', errorMessage: '更新包文件名无效，已拒绝下载' })
      }
      let finalPath: string | null = null
      for (const candidate of candidates) {
        const candidatePart = candidate + '.part'
        controller.signal.throwIfAborted()
        try {
          await mkdir(updatePathApi(candidate).dirname(candidate), { recursive: true })
          const handle = await open(candidatePart, 'w')
          await handle.close()
          finalPath = candidate
          partPath = candidatePart
          break
        } catch {
          await rm(candidatePart, { force: true }).catch(() => {})
        }
      }
      controller.signal.throwIfAborted()
      if (!finalPath || !partPath) {
        return this.updateState({
          phase: 'error',
          errorMessage: '无法创建更新目录，请检查磁盘空间及权限后重试'
        })
      }
      const endpoint = this.getMirrorEndpoint()
      const sources = await orderUpdateDownloadSources(
        buildMirrorDownloadUrls(asset, asset.browser_download_url, endpoint),
        {
          expectedSize: asset.size,
          userAgent: `HexBuddy/${this.state.currentVersion}`,
          signal: controller.signal
        }
      )
      let lastError: unknown = new Error('没有可用的下载节点')
      for (const [index, source] of sources.entries()) {
        controller.signal.throwIfAborted()
        try {
          await rm(partPath, { force: true })
          controller.signal.throwIfAborted()
          this.updateState({
            phase: 'downloading',
            downloadPercent: 0,
            transferredBytes: 0,
            downloadSource: updateDownloadSourceLabel(source.url, endpoint),
            downloadBytesPerSecond: 0,
            downloadAttempt: index + 1,
            errorMessage: undefined
          })
          await this.streamAndVerifyFile(
            source.url,
            partPath,
            asset.size,
            expectedSha256,
            controller.signal,
            index < sources.length - 1,
            source.supportsRange
          )
          controller.signal.throwIfAborted()
          await rename(partPath, finalPath)
          void this.pruneStaleTempInstallers(finalPath)
          if (generation !== this.generation) return this.getState()
          return this.updateState({
            phase: 'downloaded',
            downloadPercent: 100,
            transferredBytes: asset.size,
            downloadedFilePath: finalPath,
            downloadBytesPerSecond: 0,
            errorMessage: undefined
          })
        } catch (error) {
          controller.signal.throwIfAborted()
          lastError = error
        }
      }
      throw lastError
    } catch (error) {
      if (generation !== this.generation) return this.getState()
      const message = error instanceof Error ? error.message : String(error)
      return this.updateState({
        phase: 'error',
        downloadBytesPerSecond: 0,
        errorMessage: `更新包下载失败（${message}），可前往 GitHub 手动下载或重试`
      })
    } finally {
      if (partPath) await rm(partPath, { force: true }).catch(() => {})
    }
  }

  private async streamAndVerifyFile(
    url: string,
    destPartPath: string,
    expectedSize: number,
    expectedSha256: string,
    signal: AbortSignal,
    allowSlowFallback = false,
    supportsRange?: boolean
  ): Promise<void> {
    const samples: Array<{ at: number; bytes: number }> = [{ at: Date.now(), bytes: 0 }]
    let lastEmitAt = samples[0].at
    await downloadVerifiedFile({
      url,
      destination: destPartPath,
      expectedSize,
      expectedSha256,
      signal,
      allowSlowFallback,
      supportsRange,
      userAgent: `HexBuddy/${this.state.currentVersion}`,
      onProgress: (transferred, total) => {
        if (signal.aborted) return
        const now = Date.now()
        if (now - lastEmitAt >= 180 || transferred === total) {
          samples.push({ at: now, bytes: transferred })
          while (samples.length > 2 && now - samples[0].at > 2000) {
            samples.shift()
          }
          const anchor = samples[0]
          const bytesPerSecond = Math.round(
            ((transferred - anchor.bytes) * 1000) / Math.max(1, now - anchor.at)
          )
          lastEmitAt = now
          this.updateState({
            phase: 'downloading',
            transferredBytes: transferred,
            downloadBytesPerSecond: bytesPerSecond,
            downloadPercent: total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0
          })
        }
      }
    })
  }

  async installDownloadedUpdate(
    prepareQuit: () => void
  ): Promise<{ ok: boolean; message?: string }> {
    if (this.installing) return { ok: false, message: '正在启动更新安装，请稍候' }
    const generation = this.generation
    const filePath = this.state.downloadedFilePath
    if (!filePath || !existsSync(filePath)) {
      return { ok: false, message: '尚未下载更新安装包' }
    }
    this.installing = true
    let installerChild: ChildProcess | null = null
    let installerAbort: AbortController | null = null
    try {
      if (!this.selectedAsset || !(await isValidUpdateAsset(filePath, this.selectedAsset))) {
        this.installing = false
        if (generation !== this.generation)
          return { ok: false, message: '更新渠道已变更，请重新检查更新' }
        this.updateState({
          phase: 'error',
          downloadedFilePath: null,
          errorMessage: '更新包校验失败，请重新下载'
        })
        return { ok: false, message: '更新包校验失败，请重新下载' }
      }
      if (generation !== this.generation) {
        this.installing = false
        return { ok: false, message: '更新渠道已变更，请重新检查更新' }
      }
      if (process.platform !== 'win32') {
        void Promise.resolve(
          shell.openExternal(sanitizeReleasePageUrl(this.state.releasePageUrl, RELEASES_PAGE_URL))
        ).catch(() => {})
        this.installing = false
        return { ok: true }
      }
      if (this.state.isPortable) {
        shell.showItemInFolder(filePath)
        this.installing = false
        return {
          ok: true,
          message: '新版本便携包已校验就绪并打开所在目录，请关闭当前 HexBuddy 后直接替换旧版文件。'
        }
      }
      installerChild = spawn(filePath, [...SETUP_INSTALLER_ARGS], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      installerAbort = new AbortController()
      this.installerChild = installerChild
      this.installerAbort = installerAbort
      await waitForInstallerSpawn(installerChild, installerAbort.signal)
      installerChild.unref()
      if (generation !== this.generation) {
        try {
          installerChild.kill()
        } catch {}
        this.installing = false
        return { ok: false, message: '更新渠道已变更，请重新检查更新' }
      }
    } catch {
      this.installing = false
      if (generation !== this.generation) {
        return { ok: false, message: '更新渠道已变更，请重新检查更新' }
      }
      return { ok: false, message: '启动更新安装程序失败，请尝试前往发布页手动更新' }
    } finally {
      if (!this.installing && this.installerChild === installerChild) this.installerChild = null
      if (this.installerAbort === installerAbort) this.installerAbort = null
    }

    setTimeout(() => {
      if (generation !== this.generation) return
      if (this.installerChild === installerChild) this.installerChild = null
      prepareQuit()
      app.quit()
    }, 150)

    return { ok: true }
  }
}
