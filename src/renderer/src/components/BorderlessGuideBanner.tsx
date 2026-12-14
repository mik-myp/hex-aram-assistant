import React, { useEffect, useState } from 'react'
import type { GameLiveState } from '@shared/types'
import type { LeagueDisplayMode } from '@shared/gameDisplayTypes'

export function BorderlessGuideBanner({ gameState }: { gameState: GameLiveState }): React.JSX.Element | null {
  const [mode, setMode] = useState<LeagueDisplayMode | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [applied, setApplied] = useState(false)
  const inMatch = gameState.connectionMode === 'live-in-game'

  useEffect(() => {
    let active = true
    const receive = (next: LeagueDisplayMode): void => {
      if (active) setMode(next)
    }
    window.hexbuddy.getGameDisplayMode().then(receive).catch(() => {
      if (active) setMode(null)
    })
    const unsubscribe = window.hexbuddy.onGameDisplayModeUpdated(receive)

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (inMatch) setConfirming(false)
  }, [inMatch])

  if (dismissed || !mode?.isExclusiveFullscreen) return null

  const apply = async (): Promise<void> => {
    if (busy || inMatch) return
    setBusy(true)

    try {
      const result = await window.hexbuddy.applyLeagueBorderlessMode()
      setMessage(result.message)
      if (result.ok) {
        setApplied(true)
        setConfirming(false)
      }
    } catch {
      setMessage('设置失败，请稍后重试或在游戏内手动设置')
    } finally {
      setBusy(false)
    }
  }

  const bannerClassName = applied
    ? 'border-emerald-300/45 bg-emerald-400/10'
    : 'border-amber-300/40 bg-amber-400/10'
  const statusTitle = applied ? '无边框设置成功' : '独占全屏可能遮挡 HUD'
  const statusColor = applied ? 'text-emerald-200' : 'text-amber-200'

  return (
    <aside
      role="status"
      className={`mx-3 my-2 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs ${bannerClassName}`}
    >
      <div className="min-w-0 flex-1">
        <strong className={statusColor}>{statusTitle}</strong>
        {!applied && <span className="ml-2">Esc → 视频 → 窗口模式 → 无边框</span>}
        {inMatch && !applied && (
          <p className="mt-1 text-amber-100">对局中请按上方路径手动设置；局外可一键切换。</p>
        )}
        {confirming && !applied && <p className="mt-1">将先备份原配置，再设置无边框，下局生效。</p>}
        {message && <p className="mt-1">{message}</p>}
      </div>

      {!applied && (confirming
        ? (
          <>
            <button
              type="button"
              disabled={busy || inMatch}
              onClick={() => void apply()}
              className="cursor-pointer rounded border border-amber-200/50 px-2 py-1 disabled:opacity-50"
            >
              {busy ? '设置中…' : '确认备份并设置'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="cursor-pointer px-2 py-1"
            >
              取消
            </button>
          </>
        )
        : (
          <button
            type="button"
            disabled={busy || inMatch}
            onClick={() => setConfirming(true)}
            className="cursor-pointer rounded border border-amber-200/50 px-2 py-1 disabled:opacity-50"
          >
            局外一键设为无边框
          </button>
        ))}

      <button
        type="button"
        aria-label="关闭无边框提示"
        onClick={() => setDismissed(true)}
        className="cursor-pointer px-1"
      >
        ×
      </button>
    </aside>
  )
}
