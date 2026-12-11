import { useCallback, useEffect, useRef, useState } from 'react'
import type { LocalMatchHistorySummary } from '@shared/types'
import type { CnStatsStatus } from '@shared/cnStatsTypes'

export function useMatchHistory(onNotify: (message: string) => void) {
  const [summary, setSummary] = useState<LocalMatchHistorySummary | null>(null)
  const [status, setStatus] = useState<CnStatsStatus | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'clearing' | 'error'>('loading')
  const mounted = useRef(false), busy = useRef(false), notify = useRef(onNotify)
  const pendingRefresh = useRef(false)
  notify.current = onNotify
  const reload = useCallback(async (silent = false) => {
    if (busy.current) { if (silent) pendingRefresh.current = true; return }
    busy.current = true
    if (!silent) setPhase('loading')
    try {
      do {
        pendingRefresh.current = false
        try {
          const value = await window.hexbuddy.getMatchHistorySummary()
          if (mounted.current) { setSummary(value); setPhase('ready') }
        } catch {
          if (mounted.current && !silent) { setPhase('error'); notify.current('读取本地对局战绩失败，请重试') }
        }
      } while (mounted.current && pendingRefresh.current)
    } finally { busy.current = false }
  }, [])
  useEffect(() => {
    mounted.current = true
    void reload()
    const refreshStatus = () => window.hexbuddy.getCnStatsStatus().then(value => {
      if (mounted.current) setStatus(value)
    }).catch(() => { /* Optional counters do not block local history. */ })
    void refreshStatus()
    const timer = setInterval(() => void refreshStatus(), 5000)
    const unsubscribe = window.hexbuddy.onHistoryUpdated?.(() => void reload(true))
    return () => { mounted.current = false; clearInterval(timer); unsubscribe?.() }
  }, [reload])
  const clear = async (): Promise<void> => {
    if (busy.current) return
    busy.current = true; setPhase('clearing')
    try {
      const empty = await window.hexbuddy.clearMatchHistory()
      if (mounted.current) { setSummary(empty); notify.current('已清空纯本地对局战绩本') }
    } catch { if (mounted.current) notify.current('清空战绩本失败，请重试') }
    finally {
      busy.current = false
      if (mounted.current) { setPhase('ready'); if (pendingRefresh.current) void reload(true) }
    }
  }
  return { summary, status, phase, reload, clear }
}
