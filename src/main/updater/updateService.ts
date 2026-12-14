import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { app, shell } from 'electron'
import type { AppUpdateState } from '@shared/types'
import { isValidUpdateAsset, publishedSha256 } from './updateIntegrity'
import { downloadVerifiedFile } from './updateDownload'
import { DEFAULT_CN_STATS_ENDPOINT } from '@shared/cnStatsEndpoint'
import { buildMirrorDownloadUrls } from './updateMirror'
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

function resolveUpdateAssetPath(updateDir: string, assetName: string): string | null {
  if (!isSafeReleaseAssetName(assetName)) return null
  const base = resolve(updateDir)
  const target = resolve(base, assetName)
  const rel = relative(base, target).replace(/\\/g, '/')
  return rel && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel) ? target : null
}

const PORTABLE_UPDATE_PS1 = [
  'param([string]$Source, [string]$Target, [int]$WaitPid)',
  'try { Wait-Process -Id $WaitPid -Timeout 20 -ErrorAction SilentlyContinue } catch {}',
  'for ($i = 0; $i -lt 15; $i++) {',
  '  try {',
  '    Move-Item -LiteralPath $Source -Destination $Target -Force -ErrorAction Stop',
  '    Start-Process -FilePath $Target',
  '    break',
  '  } catch {',
  '    Start-Sleep -Seconds 1',
  '  }',
  '}',
  'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue'
].join('\r\n')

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
        const candidatePath = resolveUpdateAssetPath(join(app.getPath('temp'), 'hexbuddy-updates'), matchedAsset.name)
        if (candidatePath && await isValidUpdateAsset(candidatePath, matchedAsset)) {
          existingVerifiedPath = candidatePath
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
    if (this.state.phase === 'downloading') {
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
      downloadedFilePath: null, errorMessage: undefined })

    const updateDir = join(app.getPath('temp'), 'hexbuddy-updates')
    const finalPath = resolveUpdateAssetPath(updateDir, asset.name)
    if (!finalPath) {
      return this.updateState({ phase: 'error', errorMessage: '更新包文件名无效，已拒绝下载' })
    }
    try { await mkdir(updateDir, { recursive: true }) }
    catch { return this.updateState({ phase: 'error', errorMessage: '无法创建更新目录，请检查磁盘空间及权限后重试' }) }
    const partPath = `${finalPath}.part`

    let lastErr: Error | null = null

    for (const targetUrl of buildMirrorDownloadUrls(asset, asset.browser_download_url, this.getMirrorEndpoint())) {
      try {
        await rm(partPath, { force: true }).catch(() => {})
        this.activeAbort = new AbortController()
        this.updateState({
          phase: 'downloading',
          downloadPercent: 0,
          transferredBytes: 0,
          errorMessage: undefined
        })

        await this.streamAndVerifyFile(
          targetUrl,
          partPath,
          asset.size,
          expectedSha256,
          this.activeAbort.signal
        )
        await rm(finalPath, { force: true }).catch(() => {})
        await rename(partPath, finalPath)
        this.activeAbort = null

        return this.updateState({
          phase: 'downloaded',
          downloadPercent: 100,
          transferredBytes: asset.size,
          downloadedFilePath: finalPath,
          errorMessage: undefined
        })
      } catch (err) {
        this.activeAbort?.abort()
        lastErr = err instanceof Error ? err : new Error(String(err))
        await rm(partPath, { force: true }).catch(() => {})
      }
    }

    this.activeAbort = null
    return this.updateState({
      phase: 'error',
      errorMessage: `更新包下载失败（${lastErr?.message || '网络异常'}），可点击右侧按钮前往 GitHub 手动下载`
    })
  }

  private async streamAndVerifyFile(
    url: string,
    destPartPath: string,
    expectedSize: number,
    expectedSha256: string,
    signal: AbortSignal
  ): Promise<void> {
    let lastEmitAt = 0
    await downloadVerifiedFile({ url, destination: destPartPath, expectedSize, expectedSha256,
      signal, userAgent: `HexBuddy/${this.state.currentVersion}`,
      onProgress: (transferred, total) => {
        const now = Date.now()
        if (now - lastEmitAt >= 180 || transferred === total) {
          lastEmitAt = now
          this.updateState({ phase: 'downloading', transferredBytes: transferred,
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
    if (!this.selectedAsset || !await isValidUpdateAsset(filePath, this.selectedAsset)) {
      this.updateState({ phase: 'error', downloadedFilePath: null, errorMessage: '更新包校验失败，请重新下载' })
      return { ok: false, message: '更新包校验失败，请重新下载' }
    }

    if (process.platform !== 'win32') {
      void shell.openExternal(sanitizeReleasePageUrl(this.state.releasePageUrl, RELEASES_PAGE_URL)).catch(() => {})
      return { ok: true }
    }

    // Integrity validation awaits I/O; another invocation may have acquired the lock meanwhile.
    if (this.installing) return { ok: false, message: '正在启动更新安装，请稍候' }
    this.installing = true
    const portableTarget = process.env.PORTABLE_EXECUTABLE_FILE
    try {
      let child: ChildProcess
      if (portableTarget) {
        const scriptPath = join(app.getPath('temp'), 'hexbuddy-updates', 'apply-portable-update.ps1')
        await writeFile(scriptPath, PORTABLE_UPDATE_PS1, 'utf-8')
        child = spawn(
          'powershell.exe',
          [
            '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
            '-File', scriptPath, '-Source', filePath, '-Target', portableTarget, '-WaitPid', String(process.pid)
          ],
          { detached: true, windowsHide: true, stdio: 'ignore' }
        )
      } else {
        child = spawn(filePath, [], {
          detached: true,
          stdio: 'ignore'
        })
      }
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
