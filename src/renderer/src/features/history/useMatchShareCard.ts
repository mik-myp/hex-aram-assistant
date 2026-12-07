import { useEffect, useRef, useState } from 'react'
import type { ShareCardInput } from './historyPresentation'
import { shareAssetUrls } from './historyPresentation'
import { renderMatchShareCardDataUrl } from './shareCardCanvas'

export function useMatchShareCard(input: ShareCardInput | null, onNotify: (message: string) => void) {
  const [preview, setPreview] = useState('')
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [action, setAction] = useState<'copy' | 'save' | null>(null)
  const actionLock = useRef(false), generation = useRef(0)
  useEffect(() => {
    const current = ++generation.current
    if (!input) return
    setPreview(''); setPhase('loading')
    void (async () => {
      const assets = await window.hexbuddy.fetchShareAssetDataUrls(shareAssetUrls(input)).catch(() => ({}))
      if (generation.current !== current) return
      const png = await renderMatchShareCardDataUrl(input, assets)
      if (generation.current !== current) return
      setPreview(png); setPhase(png ? 'ready' : 'error')
    })().catch(() => { if (generation.current === current) setPhase('error') })
    return () => { generation.current++ }
  }, [input])
  const perform = async (kind: 'copy' | 'save'): Promise<void> => {
    if (actionLock.current || !input || !preview || phase !== 'ready') return
    actionLock.current = true; setAction(kind)
    const current = generation.current
    try {
      const result = kind === 'copy' ? await window.hexbuddy.copyShareImagePng(preview)
        : await window.hexbuddy.saveShareImagePng(preview, `HexBuddy-${input.heroes[input.record.heroId]?.name ?? '海斗'}-${input.record.endedAt.slice(0, 10)}`)
      if (!result.canceled) onNotify(result.message)
    } catch { onNotify(kind === 'copy' ? '复制图片失败，请重试或保存 PNG' : '保存 PNG 失败，请重试') }
    finally {
      actionLock.current = false
      if (generation.current === current) setAction(null)
    }
  }
  return { preview, phase, action, perform }
}
