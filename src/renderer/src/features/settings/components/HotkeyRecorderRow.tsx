import React, { useEffect, useRef, useState } from 'react'
import { AlertTriangle, RotateCcw, X } from 'lucide-react'
import type { ShortcutSlotStatus } from '@shared/types'
import { keyboardEventToAccelerator } from '@shared/shortcutKeys'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export interface HotkeyRecorderRowProps {
  label: string
  description: string
  value: string
  defaultValue: string
  status?: ShortcutSlotStatus
  onCommit: (nextAccel: string) => Promise<void>
}

export const HotkeyRecorderRow: React.FC<HotkeyRecorderRowProps> = ({
  label,
  description,
  value,
  defaultValue,
  status,
  onCommit
}) => {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'saving'>('idle')
  const [error, setError] = useState('')
  const active = useRef(false)
  const sessionToken = useRef('')
  const mounted = useRef(true)
  const recording = phase === 'recording'

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (active.current) {
        active.current = false
        void window.hexbuddy.setShortcutRecording(false, sessionToken.current).catch(() => {})
      }
    }
  }, [])

  const finish = async (token = sessionToken.current): Promise<void> => {
    if (sessionToken.current === token) active.current = false
    try {
      await window.hexbuddy.setShortcutRecording(false, token)
    } catch {
      if (mounted.current) setError('恢复快捷键失败，请重新打开设置后重试')
    }
    if (mounted.current && sessionToken.current === token) setPhase('idle')
  }
  const start = async (): Promise<void> => {
    active.current = true
    const token = crypto.randomUUID()
    sessionToken.current = token
    setError('')
    setPhase('starting')
    try {
      await window.hexbuddy.setShortcutRecording(true, token)
      if (!mounted.current || !active.current || sessionToken.current !== token) {
        await finish(token)
        return
      }
      setPhase('recording')
    } catch {
      if (sessionToken.current !== token) return
      active.current = false
      if (mounted.current) {
        setError('无法开始录制，请重试')
        setPhase('idle')
      }
    }
  }
  const commit = async (next: string): Promise<void> => {
    const wasRecording = active.current
    const token = sessionToken.current
    active.current = false
    setError('')
    setPhase('saving')
    try {
      if (wasRecording) {
        // Re-enable the previous bindings before saving so registration reports real OS conflicts.
        await window.hexbuddy.setShortcutRecording(false, token)
      }
      await onCommit(next)
    } catch {
      if (mounted.current) setError('保存失败，原绑定未更改，请重试')
    } finally {
      if (mounted.current && sessionToken.current === token) setPhase('idle')
    }
  }
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'starting') return
    const cancel = (): void => {
      void finish()
    }
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [phase])
  const handleKeyDown = (event: React.KeyboardEvent): void => {
    if (!recording) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') {
      void finish()
      return
    }
    const accelerator = keyboardEventToAccelerator(event)
    if (accelerator) void commit(accelerator)
    else setError('请使用组合键或 F1–F24；Esc 取消')
  }
  const hasConflict = Boolean(value && status && !status.registered)
  const busy = phase === 'starting' || phase === 'saving'

  return (
    <div className="rounded-lg border border-border bg-[#10192b] p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-xs font-semibold text-foreground flex items-center gap-2">
            <span>{label}</span>
            {!value ? (
              <Badge variant="outline">已停用</Badge>
            ) : hasConflict ? (
              <Badge variant="destructive">热键冲突</Badge>
            ) : (
              <Badge variant="emerald">已绑定</Badge>
            )}
          </div>
          <p className="text-2xs text-muted-foreground mt-0.5">{description}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={recording ? 'cyan' : 'outline'}
            disabled={phase === 'saving'}
            data-shortcut-recording={active.current}
            aria-label={`修改${label}快捷键`}
            onClick={() => {
              if (!busy) void (recording ? finish() : start())
            }}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              if (active.current && phase !== 'saving') void finish()
            }}
            className={
              recording
                ? 'h-8 min-w-36 px-3 font-mono font-semibold'
                : 'h-8 min-w-36 px-3 font-mono font-semibold bg-[#0b1220] border-primary/40 text-[#f0e6d2] hover:border-primary'
            }
          >
            {busy
              ? '正在保存 / 准备…'
              : recording
                ? '请按组合键（Esc 取消）'
                : value || '未绑定（点击录制）'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={busy || recording || !value}
            title="删除并停用"
            aria-label={`删除${label}快捷键`}
            onClick={() => void commit('')}
          >
            <X />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={busy || recording || value === defaultValue}
            title={`重置为 ${defaultValue}`}
            aria-label={`重置${label}快捷键`}
            onClick={() => void commit(defaultValue)}
          >
            <RotateCcw />
          </Button>
        </div>
      </div>
      {(error || (hasConflict && status?.error)) && (
        <div role="alert" className="text-2xs text-rose-300 flex items-center gap-1.5">
          <AlertTriangle className="size-3.5 shrink-0" />
          {error || status?.error}
        </div>
      )}
    </div>
  )
}
