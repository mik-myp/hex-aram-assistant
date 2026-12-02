import { useEffect, useMemo, useState } from 'react'
import type { AugmentMeta, GameLiveState, PickedAugmentSource } from '@shared/types'
import { matchesSearchQuery, toPinyinIndex } from '@shared/pinyin'
import { shouldShowAugmentConfirmStrip } from '../hudPresentation'

const SOURCES: Record<PickedAugmentSource, string> = {
  'api-verified': '实时字段佐证', 'auto-inferred': '自动推断', 'user-confirmed': '玩家确认', simulator: '演练'
}
interface Props {
  state: GameLiveState
  augments: Record<string, AugmentMeta>
  enterInteractive: () => void
  leaveInteractive: () => void
  manualEntryOpen: boolean
  onManualEntryClose: () => void
}
export function HudAugmentConfirmStrip({ state, augments, enterInteractive, leaveInteractive,
  manualEntryOpen, onManualEntryClose }: Props) {
  const pending = state.pendingAugmentConfirmation
  const [folded, setFolded] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setFolded(Boolean(pending && Date.now() >= pending.expiresAt))
    if (!pending) return
    const timer = setTimeout(() => setFolded(true), Math.max(0, pending.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [pending?.offerId, pending?.expiresAt])
  useEffect(() => {
    if (manualEntryOpen) setEditing('')
  }, [manualEntryOpen])
  const catalog = useMemo(() => Object.values(augments).map(a => {
    const py = toPinyinIndex(a.name)
    return { ...a, pinyinFull: py.full, pinyinInitials: py.initials }
  }), [augments])
  const matches = query.trim() ? catalog.filter(a => !state.pickedAugmentIds.includes(a.id) && matchesSearchQuery(query, a)).slice(0, 8) : []
  if (state.connectionMode !== 'live-in-game') return null
  const hasPicked = state.pickedAugmentIds.length > 0
  if (!shouldShowAugmentConfirmStrip(state, editing !== null, manualEntryOpen, error)) return null
  const action = async (run: () => Promise<GameLiveState>): Promise<void> => {
    if (busy) return
    setBusy(true); setError('')
    try { await run(); setEditing(null); setQuery(''); onManualEntryClose() }
    catch (err) { setError(err instanceof Error ? err.message : '记录更新失败') }
    finally { setBusy(false) }
  }
  return <div data-hud-interactive="1" data-hud-capture-mask="1" onMouseEnter={enterInteractive} onMouseLeave={leaveInteractive}
    className="pointer-events-auto mt-1 rounded-lg border border-white/15 bg-[#0B1424]/95 px-2 py-1 text-[10px] max-w-[480px] whitespace-normal">
    <div className="flex items-center gap-1">
      {hasPicked && <span className="text-slate-400">已选</span>}
      {!hasPicked && !pending && <span className="text-slate-400">录入海克斯</span>}
      {state.pickedAugmentIds.map(id => {
        const record = state.pickedAugments?.find(row => row.augmentId === id)
        return <button key={id} type="button" disabled={busy} onClick={() => { setEditing(id); setQuery('') }}
          title={`${augments[id]?.name} · ${record ? SOURCES[record.source] : '历史记录'} · ${record?.evidence ?? ''}；点击纠正或移除`}
          className="flex items-center gap-0.5 text-[#E2C992] cursor-pointer hover:bg-white/15 rounded px-1">
          <img src={augments[id]?.iconUrl} alt={augments[id]?.name} className="w-[18px] h-[18px] rounded-full" />
          {record?.source === 'auto-inferred' && <span>推断</span>}</button>
      })}
      {hasPicked && <button type="button" disabled={busy} onClick={() => { setEditing(''); setQuery('') }}
        aria-label="补录已选海克斯" className="text-[#5CF2E5] cursor-pointer px-1">＋补录</button>}
      {pending && folded && <button type="button" onClick={() => setFolded(false)} className="text-amber-200 cursor-pointer">待确认一轮</button>}
      {state.modeSupport?.manualConfirmed && <span className="text-amber-200">手动确认模式</span>}
    </div>
    {pending && !folded && <div className="flex flex-wrap items-center gap-1 mt-1 text-slate-200">
      <span>刚选了哪张？</span>
      {pending.candidateIds.map(id => <button type="button" key={id} disabled={busy}
        title={pending.inferredAugmentId === id ? pending.inferredReason : undefined}
        onClick={() => void action(() => window.hexbuddy.confirmLiveAugmentPick(id, pending.offerId))}
        className={`rounded border px-1.5 py-0.5 cursor-pointer ${pending.inferredAugmentId === id ? 'border-amber-300' : 'border-white/20'}`}>
        {augments[id]?.name ?? id}</button>)}
      <button type="button" disabled={busy} onClick={() => void action(() => window.hexbuddy.skipLiveAugmentConfirmation(pending.offerId))}
        className="text-slate-400 cursor-pointer">跳过</button>
    </div>}
    {editing !== null && <div className="space-y-1 mt-1">
      <div className="flex gap-2 items-center">
        <input autoFocus value={query} placeholder="中文 / 拼音 / 首字母搜索" onChange={event => setQuery(event.target.value)}
          className="rounded bg-white/10 px-2 py-1 text-white w-52 outline-none" aria-label="搜索已选海克斯" />
        {editing && <button type="button" disabled={busy} className="text-rose-200 cursor-pointer"
          onClick={() => void action(() => window.hexbuddy.removeLiveAugmentPick(editing))}>移除 {augments[editing]?.name}</button>}
        <button type="button" onClick={() => { setEditing(null); onManualEntryClose() }} className="text-slate-400 cursor-pointer">收起</button>
      </div>
      <div className="flex flex-wrap gap-1">{matches.map(a => <button type="button" key={a.id} disabled={busy}
        onClick={() => void action(() => editing ? window.hexbuddy.replaceLiveAugmentPick(editing, a.id) : window.hexbuddy.addManualPickedAugment(a.id))}
        className="px-1.5 py-1 border border-white/15 rounded text-slate-200 hover:border-teal-400 cursor-pointer">{a.name}</button>)}</div>
    </div>}
    {error && <p role="alert" className="text-rose-200">{error}</p>}
  </div>
}
