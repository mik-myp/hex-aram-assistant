import { clipboard } from 'electron'
import { logDiag } from '../logger/diagLogger'
import { runtime } from './runtimeStore'

let clipboardQueue: Promise<void> = Promise.resolve()
let clipboardRevision = 0
let pendingOriginalClipboard: string | null = null
let lastWrittenShopItem: string | null = null

export function copyShopItemWithOptionalRestore(itemName: string): Promise<{ restoredAfterSec: number }> {
  if (typeof itemName !== 'string' || !itemName) return Promise.resolve({ restoredAfterSec: 0 })
  const revision = ++clipboardRevision
  if (runtime.clipboardRestoreTimer) {
    clearTimeout(runtime.clipboardRestoreTimer)
    runtime.clipboardRestoreTimer = null
  }
  const result = clipboardQueue.then(async () => {
    const restore = runtime.currentPrefs.restoreClipboardAfterCopy
    if (restore) {
      const currentClip = await clipboard.readText()
      if (pendingOriginalClipboard === null || currentClip !== lastWrittenShopItem) {
        pendingOriginalClipboard = currentClip
      }
    } else {
      pendingOriginalClipboard = null
      lastWrittenShopItem = null
    }
    const previous = pendingOriginalClipboard ?? ''
    await clipboard.writeText(itemName)
    lastWrittenShopItem = restore ? itemName : null
    if (!restore || revision !== clipboardRevision) return { restoredAfterSec: 0 }
    const restorePreviousText = async (): Promise<void> => {
      try {
        if (revision === clipboardRevision && await clipboard.readText() === itemName &&
            revision === clipboardRevision) {
          await clipboard.writeText(previous)
        }
      } catch {
        logDiag('CLIPBOARD', 'Could not restore previous clipboard text')
      } finally {
        if (revision === clipboardRevision) {
          runtime.clipboardRestoreTimer = null
          pendingOriginalClipboard = null
          lastWrittenShopItem = null
        }
      }
    }
    runtime.clipboardRestoreTimer = setTimeout(() => {
      // A restoration already writing must finish before a newer copy writes.
      const restoration = clipboardQueue.then(restorePreviousText)
      clipboardQueue = restoration.then(() => {}, () => {})
    }, 10_000)
    return { restoredAfterSec: 10 }
  })
  clipboardQueue = result.then(() => {}, () => {})
  return result
}
