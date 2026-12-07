import { writeFile } from 'node:fs/promises'
import { BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import type { ShareImageResult } from '@shared/shareTypes'
import { logDiag } from '../logger/diagLogger'
import { ShareAssetProxy } from './shareAssetProxy'

const PNG_PREFIX = 'data:image/png;base64,'
const MAX_PNG_BYTES = 4 * 1024 * 1024
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export function decodeSharePng(input: unknown): Buffer | null {
  if (typeof input !== 'string' || !input.startsWith(PNG_PREFIX) ||
      input.length > PNG_PREFIX.length + 4 * Math.ceil(MAX_PNG_BYTES / 3)) return null
  const encoded = input.slice(PNG_PREFIX.length)
  if (!encoded.length || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return null
  const buffer = Buffer.from(encoded, 'base64')
  if (!buffer.length || buffer.length > MAX_PNG_BYTES || buffer.toString('base64') !== encoded ||
      !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  return buffer
}

export function safeShareFileName(input: unknown): string {
  const name = (typeof input === 'string' ? input : '').replace(/\.png$/i, '')
    .replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 80)
  const safe = !name || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name) ? 'HexBuddy-海斗战绩' : name
  return `${safe}.png`
}

function validatedImage(input: unknown): { buffer: Buffer; image: Electron.NativeImage } | null {
  const buffer = decodeSharePng(input)
  if (!buffer) return null
  const image = nativeImage.createFromBuffer(buffer)
  return image.isEmpty() ? null : { buffer, image }
}

export function registerShareIpc(): void {
  const assets = new ShareAssetProxy()
  let saving = false
  ipcMain.handle('share:fetch-asset-data-urls', (_event, urls: unknown) => assets.fetchDataUrls(urls))
  ipcMain.handle('share:copy-image-png', async (_event, dataUrl: unknown): Promise<ShareImageResult> => {
    try {
      const value = validatedImage(dataUrl)
      if (!value) return { ok: false, message: '图片无效，请重新生成 PNG（最大 4MB）' }
      // Electron 45 replaced writeImage with the asynchronous, MIME-scoped ClipboardItem API.
      if ('writeImage' in clipboard && typeof clipboard.writeImage === 'function') await clipboard.writeImage(value.image)
      else await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(value.image.toPNG())], { type: 'image/png' }) })])
      return { ok: true, message: '战绩卡图片已复制到剪贴板' }
    } catch {
      logDiag('SHARE', 'Could not copy PNG to clipboard')
      return { ok: false, message: '复制图片失败，请重试或保存 PNG' }
    }
  })
  ipcMain.handle('share:save-image-png', async (event: IpcMainInvokeEvent, dataUrl: unknown, suggestedName: unknown): Promise<ShareImageResult> => {
    if (saving) return { ok: false, message: '请先完成当前保存操作' }
    saving = true
    try {
      const value = validatedImage(dataUrl)
      if (!value) return { ok: false, message: '图片无效，请重新生成 PNG（最大 4MB）' }
      const options = { title: '保存海斗战绩卡', defaultPath: safeShareFileName(suggestedName),
        filters: [{ name: 'PNG 图片', extensions: ['png'] }] }
      const parent = BrowserWindow.fromWebContents(event.sender)
      const selected = await (parent ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options))
      if (selected.canceled || !selected.filePath) return { ok: false, canceled: true, message: '已取消保存' }
      await writeFile(selected.filePath, value.buffer)
      return { ok: true, filePath: selected.filePath, message: '战绩卡 PNG 已保存' }
    } catch {
      logDiag('SHARE', 'Could not save PNG')
      return { ok: false, message: '保存 PNG 失败，请选择可写入的目录后重试' }
    } finally { saving = false }
  })
}
