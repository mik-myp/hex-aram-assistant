import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join, posix, win32 as pathWin } from 'node:path'
import { app, shell } from 'electron'
import type { AppUpdateState } from '@shared/types'
import { isValidUpdateAsset, publishedSha256 } from './updateIntegrity'
import { downloadVerifiedFile } from './updateDownload'
import { DEFAULT_CN_STATS_ENDPOINT } from '@shared/cnStatsEndpoint'
import { buildMirrorDownloadUrls } from './updateMirror'
import { orderUpdateDownloadUrls, updateDownloadSourceLabel } from './updateSources'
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

function updatePathApi(value: string): typeof pathWin {
  return pathWin.isAbsolute(value) && !posix.isAbsolute(value) ? pathWin : posix
}

function normalizedUpdatePath(value: string): string {
  return updatePathApi(value).resolve(value).replace(/\\/g, '/').toLowerCase()
}

function resolveUpdateAssetPath(updateDir: string, assetName: string, portableTarget?: string): string | null {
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

function waitForInstallerSpawn(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSpawn = (): void => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      child.removeListener('spawn', onSpawn)
      reject(new Error('Installer startup timed out'))
    }, 5000)
    child.once('spawn', onSpawn)
    // Keep this one-shot listener after success/timeout too, so a late error is never unhandled.
    child.once('error', (error) => {
      clearTimeout(timer)
      child.removeListener('spawn', onSpawn)
      reject(error)
    })
  })
}

export class AppUpdateService {
  private state: AppUpdateState
  private selectedAsset: GithubReleaseAsset | null = null
  private listeners = new Set<(state: AppUpdateState) => void>()
  private activeAbort: AbortController | null = null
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

  private updateAssetPaths(assetName: string): string[] {
    const portableTarget = this.state.isPortable ? process.env.PORTABLE_EXECUTABLE_FILE : undefined
    const directories: string[] = []
    if (portableTarget) {
      directories.push(updatePathApi(portableTarget).dirname(portableTarget))
      try { directories.push(app.getPath('downloads')) } catch {}
    }
    directories.push(join(app.getPath('temp'), 'hexbuddy-updates'))
    return [...new Set(directories.map(directory => resolveUpdateAssetPath(directory, assetName, portableTarget))
      .filter((candidate): candidate is string => candidate !== null))]
  }

  async checkForUpdates(): Promise<AppUpdateState> {
    if (this.state.phase === 'checking' || this.state.phase === 'downloading') {
      return this.getState()
    }

    this.updateState({
      phase: 'checking',
      errorMessage: undefined
    })

    try {
      const data = await fetchLatestRelease(this.getMirrorEndpoint(), `HexBuddy/${this.state.currentVersion}`)

      const latestVer = normalizeVersion(data.tag_name || '')
      if (!latestVer) {
        throw new Error('未解析到有效版本号')
      }

      const hasUpdate = compareSemver(latestVer, this.state.currentVersion) > 0
      const matchedAsset = selectMatchingReleaseAsset(data.assets || [], this.state.isPortable)
      this.selectedAsset = matchedAsset

      let existingVerifiedPath: string | null = null
      if (hasUpdate && matchedAsset) {
        for (const candidatePath of this.updateAssetPaths(matchedAsset.name)) {
          if (await isValidUpdateAsset(candidatePath, matchedAsset)) {
            existingVerifiedPath = candidatePath
            break
          }
        }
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
    }
  }

  async downloadUpdate(): Promise<AppUpdateState> {
    if (this.state.phase === 'checking' || this.state.phase === 'downloading') {
      return this.getState()
    }
    if (!this.state.hasUpdate || !this.selectedAsset) {
      await this.checkForUpdates()
    }
    const asset = this.selectedAsset
    if (!this.state.hasUpdate || !asset) {
      return this.getState()
    }

    if (process.platform !== 'win32') {
      void shell.openExternal(sanitizeReleasePageUrl(this.state.releasePageUrl, RELEASES_PAGE_URL)).catch(() => {})
      return this.getState()
    }

    const expectedSha256 = publishedSha256(asset.digest)
    if (!expectedSha256) {
      return this.updateState({ phase: 'error', downloadedFilePath: null,
        errorMessage: '更新包缺少可信 SHA-256 摘要，已停用自动安装，请前往 GitHub 发布页手动下载' })
    }
    // Set the lock before filesystem awaits so simultaneous IPC calls cannot share a .part file.
    this.updateState({ phase: 'downloading', downloadPercent: 0, transferredBytes: 0,
      downloadedFilePath: null, downloadSource: '正在选择下载节点', downloadBytesPerSecond: 0,
      downloadAttempt: 0, errorMessage: undefined })

    const candidates = this.updateAssetPaths(asset.name)
    if (candidates.length === 0) {
      return this.updateState({ phase: 'error', errorMessage: '更新包文件名无效，已拒绝下载' })
    }
    let finalPath: string | null = null
    for (const candidate of candidates) {
      const candidatePart = candidate + '.part'
      try {
        await mkdir(updatePathApi(candidate).dirname(candidate), { recursive: true })
        const handle = await open(candidatePart, 'w')
        await handle.close()
        finalPath = candidate
        break
      } catch {
        await rm(candidatePart, { force: true }).catch(() => {})
      }
    }
    if (!finalPath) {
      return this.updateState({ phase: 'error', errorMessage: '无法创建更新目录，请检查磁盘空间及权限后重试' })
    }
    const partPath = finalPath + '.part'

    const controller = new AbortController()
    this.activeAbort = controller
    try {
      const endpoint = this.getMirrorEndpoint()
      const urls = await orderUpdateDownloadUrls(buildMirrorDownloadUrls(asset, asset.browser_download_url, endpoint), {
        expectedSize: asset.size, userAgent: `HexBuddy/${this.state.currentVersion}`, signal: controller.signal
      })
      let lastError: unknown = new Error('没有可用的下载节点')
      for (const [index, targetUrl] of urls.entries()) {
        controller.signal.throwIfAborted()
        try {
          await rm(partPath, { force: true })
          this.updateState({ phase: 'downloading', downloadPercent: 0, transferredBytes: 0,
            downloadSource: updateDownloadSourceLabel(targetUrl, endpoint), downloadBytesPerSecond: 0,
            downloadAttempt: index + 1, errorMessage: undefined })
          await this.streamAndVerifyFile(targetUrl, partPath, asset.size, expectedSha256, controller.signal, index < urls.length - 1)
          await rename(partPath, finalPath)
          return this.updateState({ phase: 'downloaded', downloadPercent: 100, transferredBytes: asset.size,
            downloadedFilePath: finalPath, downloadBytesPerSecond: 0, errorMessage: undefined })
        } catch (error) {
          controller.signal.throwIfAborted()
          lastError = error
        }
      }
      throw lastError
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return this.updateState({ phase: 'error', downloadBytesPerSecond: 0,
        errorMessage: `更新包下载失败（${message}），可前往 GitHub 手动下载或重试` })
    } finally {
      this.activeAbort = null
      await rm(partPath, { force: true }).catch(() => {})
    }
  }

  private async streamAndVerifyFile(
    url: string,
    destPartPath: string,
    expectedSize: number,
    expectedSha256: string,
    signal: AbortSignal,
    allowSlowFallback = false
  ): Promise<void> {
    let lastEmitAt = Date.now()
    let lastTransferred = 0
    await downloadVerifiedFile({ url, destination: destPartPath, expectedSize, expectedSha256,
      signal, allowSlowFallback, userAgent: `HexBuddy/${this.state.currentVersion}`,
      onProgress: (transferred, total) => {
        const now = Date.now()
        if (now - lastEmitAt >= 180 || transferred === total) {
          const bytesPerSecond = Math.round((transferred - lastTransferred) * 1000 / Math.max(1, now - lastEmitAt))
          lastEmitAt = now
          lastTransferred = transferred
          this.updateState({ phase: 'downloading', transferredBytes: transferred,
            downloadBytesPerSecond: bytesPerSecond,
            downloadPercent: total > 0 ? Math.min(99, Math.round(transferred / total * 100)) : 0 })
        }
      }
    })
  }

  async installDownloadedUpdate(
    prepareQuit: () => void
  ): Promise<{ ok: boolean; message?: string }> {
    if (this.installing) return { ok: false, message: '正在启动更新安装，请稍候' }
    const filePath = this.state.downloadedFilePath
    if (!filePath || !existsSync(filePath)) {
      return { ok: false, message: '尚未下载更新安装包' }
    }
    this.installing = true
    try {
      if (!this.selectedAsset || !await isValidUpdateAsset(filePath, this.selectedAsset)) {
        this.installing = false
        this.updateState({ phase: 'error', downloadedFilePath: null, errorMessage: '更新包校验失败，请重新下载' })
        return { ok: false, message: '更新包校验失败，请重新下载' }
      }
      if (process.platform !== 'win32') {
        void shell.openExternal(sanitizeReleasePageUrl(this.state.releasePageUrl, RELEASES_PAGE_URL)).catch(() => {})
        this.installing = false
        return { ok: true }
      }
      if (this.state.isPortable) {
        shell.showItemInFolder(filePath)
        this.installing = false
        return { ok: true, message: '新版本便携包已校验就绪并打开所在目录，请关闭当前 HexBuddy 后直接替换旧版文件。' }
      }
      const child = spawn(filePath, [], { detached: true, stdio: 'ignore' })
      await waitForInstallerSpawn(child)
      child.unref()
      prepareQuit()
    } catch {
      this.installing = false
      return { ok: false, message: '启动更新安装程序失败，请尝试前往发布页手动更新' }
    }

    setTimeout(() => {
      app.quit()
    }, 150)

    return { ok: true }
  }
}
