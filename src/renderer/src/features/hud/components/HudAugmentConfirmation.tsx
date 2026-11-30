import React, { useEffect, useState } from 'react'
import { getAugmentSelection } from '@shared/augmentSelection'
import type { AugmentMeta, GameLiveState } from '@shared/types'

interface Props {
  gameState: GameLiveState
  augments: Record<string, AugmentMeta>
  enterInteractive: () => void
  leaveInteractive: () => void
}

export const HudAugmentConfirmation: React.FC<Props> = ({
  gameState, augments, enterInteractive, leaveInteractive
}) => {
  const selection = getAugmentSelection(gameState)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AugmentMeta[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => { setExpanded(false); setQuery(''); setError('') }, [selection.offerId])
  useEffect(() => {
    let current = true
    if (!query.trim()) { setResults([]); return }
    window.hexbuddy.searchAugments(query).then((rows) => { if (current) setResults(rows) })
    return () => { current = false }
  }, [query])

  const confirm = async (id: string): Promise<void> => {
    setBusy(true)
    setError('')
    try { await window.hexbuddy.confirmAugment(id, selection.offerId) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const showChoices = expanded || selection.phase !== 'offered'
  const rows = query.trim() ? results : selection.candidateIds.map((id) => augments[id]).filter(Boolean)
  return (
    <div data-hud-interactive="1" onMouseEnter={enterInteractive} onMouseLeave={leaveInteractive}
      className="pointer-events-auto mt-2 p-2.5 w-[420px] max-h-[260px] overflow-y-auto rounded-lg border border-amber-400/45 bg-[#09101D]/95 text-[#F0E6D2] shadow-xl whitespace-normal">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-amber-200 font-semibold">{selection.phase === 'offered'
          ? '先在游戏中选择海克斯，选后确认记录' : '请确认实际已选海克斯，再安排购装'}</span>
        {selection.phase === 'offered' && <button className="shrink-0 underline cursor-pointer"
          onClick={() => setExpanded((v) => !v)}>{expanded ? '收起' : '我已选完'}</button>}
      </div>
      {showChoices && <>
        <p className="text-[10px] text-[#94A3B8] my-1">此处只记录选择；不会替你操作游戏。候选缺失或识别有误可搜索补录。</p>
        <input aria-label="搜索实际已选海克斯" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索实际已选海克斯 / 拼音" className="w-full rounded border border-white/20 bg-black/40 px-2 py-1 text-[11px] outline-none" />
        <div className="flex flex-wrap gap-1 mt-2">
          {rows.map((augment) => <button key={augment.id} disabled={busy || gameState.pickedAugmentIds.includes(augment.id)}
            onClick={() => void confirm(augment.id)} className="rounded border border-[#0AC8B9]/40 px-2 py-1 text-[11px] hover:bg-[#0AC8B9]/20 disabled:opacity-40 cursor-pointer">
            已在游戏中选择：{augment.name}
          </button>)}
        </div>
      </>}
      {error && <p role="alert" className="text-rose-300 text-[11px] mt-1">{error}</p>}
    </div>
  )
}
