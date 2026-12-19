import React, { useEffect, useRef, useState } from 'react'
import { confirmationVisibilityReducer, createConfirmationVisibility } from '../augmentConfirmationPresentation'
import type { AugmentMeta, GameLiveState } from '@shared/types'

interface Props {
  gameState: GameLiveState
  augments: Record<string, AugmentMeta>
  showNames?: boolean
}

const SOURCE_LABELS: Record<string, string> = {
  'api-verified': '面板核验', 'auto-inferred': '自动推断', 'user-confirmed': '玩家确认', simulator: '模拟器'
}

export const HudPickedAugmentsStrip: React.FC<Props> = ({
  gameState, augments, showNames = false
}) => {
  const picked = gameState.pickedAugmentIds.slice(0, 6)
  return <span className={`inline-flex items-center gap-1 ${showNames ? 'flex-wrap' : 'h-[18px] shrink-0 flex-nowrap'}`}>
    {picked.map(id => {
      const augment = augments[id]
      if (!augment) return null
      const source = gameState.pickedAugments?.find(row => row.augmentId === id)?.source ?? 'auto-inferred'
      return <button key={id} type="button" aria-label={`移除误识海克斯：${augment.name}`}
        title={`${augment.name} · ${SOURCE_LABELS[source] ?? source} · 点击移除误识`}
        onClick={() => { void window.hexbuddy.removeLiveAugmentPick(id).catch(() => {}) }}
        className={`overflow-hidden rounded-full border border-white/25 hover:border-rose-300 cursor-pointer ${showNames ? 'inline-flex items-center gap-1 px-1 py-0.5 text-[9px] text-[#F0E6D2]' : 'h-[18px] w-[18px] shrink-0'}`}>
        {augment.iconUrl ? <img src={augment.iconUrl} alt="" className={showNames
          ? 'h-4 w-4 shrink-0 rounded-full object-cover' : 'h-[18px] w-[18px] shrink-0 object-cover'} />
          : <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[#C8AA6E]/25 text-[#E2C992] ${showNames ? 'h-4 w-4 text-[9px]' : 'h-[18px] w-[18px] text-[10px]'}`}>{augment.name.slice(0, 1)}</span>}
        {showNames && augment.name}
      </button>
    })}
  </span>
}

interface ConfirmationProps extends Props { enterInteractive: () => void; leaveInteractive: () => void }
export const HudAugmentConfirmationBar: React.FC<ConfirmationProps> = ({
  gameState, augments, enterInteractive, leaveInteractive
}) => {
  const pending = gameState.pendingAugmentConfirmation
  const [visibility, setVisibility] = useState(() => createConfirmationVisibility(
    pending?.offerId ?? null, gameState.isDead, Date.now()))
  const interacting = useRef(false)
  const leaveRef = useRef(leaveInteractive)
  leaveRef.current = leaveInteractive
  const visible = Boolean(pending && (visibility.offerId !== pending.offerId || !visibility.snoozed))

  useEffect(() => {
    setVisibility(previous => confirmationVisibilityReducer(previous, { type: 'sync',
      offerId: pending?.offerId ?? null, isDead: gameState.isDead, now: Date.now() }))
  }, [pending?.offerId, gameState.isDead])

  useEffect(() => {
    if (!pending || visibility.offerId !== pending.offerId || visibility.deadline === null) return
    const timer = setTimeout(() => setVisibility(previous => confirmationVisibilityReducer(previous,
      { type: 'timeout', now: Date.now() })), Math.max(0, visibility.deadline - Date.now()))
    return () => clearTimeout(timer)
  }, [pending?.offerId, visibility.offerId, visibility.deadline])

  useEffect(() => () => {
    if (interacting.current) {
      interacting.current = false
      leaveRef.current()
    }
  }, [visible, pending?.offerId])

  return pending && visible ? <div data-hud-interactive="1" data-hud-capture-mask="1"
      onMouseEnter={() => {
        interacting.current = true
        setVisibility(previous => confirmationVisibilityReducer(previous, { type: 'hover', hovering: true, now: Date.now() }))
        enterInteractive()
      }} onMouseLeave={() => {
        interacting.current = false
        setVisibility(previous => confirmationVisibilityReducer(previous, { type: 'hover', hovering: false, now: Date.now() }))
        leaveInteractive()
      }}
      className="pointer-events-auto mt-1 flex max-w-[min(560px,90vw)] flex-wrap items-center gap-1 rounded-lg border border-[#C8AA6E]/45 bg-[#0B1424]/95 px-2 py-1 shadow-xl">
      <span className="mr-1 text-[10px] text-[#E2C992]">刚选了哪张？</span>
      {pending.candidateIds.slice(0, 4).map(id => {
        const augment = augments[id]
        if (!augment) return null
        return <button key={id} type="button" title={augment.name}
          onClick={() => { void window.hexbuddy.confirmLiveAugmentPick(id, pending.offerId).catch(() => {}) }}
          className="flex items-center gap-1 rounded-full border border-white/15 px-1.5 py-0.5 text-[10px] text-[#F0E6D2] hover:border-[#0AC8B9] cursor-pointer">
          {augment.iconUrl ? <img src={augment.iconUrl} alt="" className="h-4 w-4 shrink-0 rounded-full object-cover" />
            : <span aria-hidden="true" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#C8AA6E]/25 text-[9px] text-[#E2C992]">{augment.name.slice(0, 1)}</span>}
          <span className="max-w-16 truncate">{augment.name}</span>
        </button>
      })}
      <button type="button" aria-label="暂不确认" title="关闭确认提示"
        onClick={() => { void window.hexbuddy.skipLiveAugmentConfirmation(pending.offerId).catch(() => {}) }}
        className="rounded px-1 text-xs text-[#94A3B8] hover:text-white cursor-pointer">×</button>
    </div> : null
}
