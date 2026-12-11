import React, { useState } from 'react'
import type { AugmentPreferenceMode } from '@shared/types'

const MODES: Array<[AugmentPreferenceMode, string]> = [['balanced', '综合'], ['fun', '爽局'], ['winrate', '胜率']]

export const HudAugmentModeButtons: React.FC<{ mode: AugmentPreferenceMode }> = ({ mode }) => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = async (augmentPreferenceMode: AugmentPreferenceMode): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try { await window.hexbuddy.savePrefs({ augmentPreferenceMode }) }
    catch { setError('切换评分偏好失败，请重试') }
    finally { setBusy(false) }
  }
  return <div className="flex flex-wrap items-center gap-1 text-[10px]" aria-label="海克斯评分偏好">
    <span className="text-[#94A3B8]">海克斯</span>
    {MODES.map(([value, label]) => <button type="button" key={value} disabled={busy} aria-pressed={mode === value}
      onClick={() => void change(value)} className={`rounded border px-2 py-0.5 cursor-pointer ${mode === value ? 'border-amber-400/60 text-amber-200' : 'border-white/15 text-[#CBD5E1]'}`}>{label}</button>)}
    {error && <span role="alert" className="text-rose-200">{error}</span>}
  </div>
}
