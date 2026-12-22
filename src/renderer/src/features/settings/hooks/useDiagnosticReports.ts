import { useEffect, useRef, useState } from 'react'
import type {
  DiagnosticReportActionResult,
  DiagnosticReportPreview,
  DiagnosticReportStatus
} from '@shared/diagnosticReports'
import type { UserPreferences } from '@shared/types'

interface Options {
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}

type Operation = 'preferences' | 'preview' | 'submit' | 'flush' | 'clear' | 'open'
interface FrozenPreview {
  snapshot: DiagnosticReportPreview
  json: string
}

function receiptUrl(value: string | undefined): string | undefined {
  const match = value?.match(
    /^https:\/\/github\.com\/mik-myp\/hex-aram-assistant\/issues\/[1-9]\d*$/
  )
  return match?.[0] === value ? value : undefined
}

export function useDiagnosticReports({ onPatchPref, onNotify }: Options) {
  const [status, setStatus] = useState<DiagnosticReportStatus | null>(null)
  const [description, setDescription] = useState('')
  const [preview, setPreview] = useState<FrozenPreview | null>(null)
  const [consent, setConsent] = useState(false)
  const [operation, setOperation] = useState<Operation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<DiagnosticReportActionResult | null>(null)
  const [inMatch, setInMatch] = useState(false)
  const lifetime = useRef<object | null>(null)
  const actionLock = useRef<object | null>(null)
  const statusVersion = useRef(0)
  const descriptionVersion = useRef(0)
  const previewRef = useRef<FrozenPreview | null>(null)
  const consentRef = useRef(false)

  const invalidatePreview = (): void => {
    previewRef.current = null
    consentRef.current = false
    setPreview(null)
    setConsent(false)
  }

  useEffect(() => {
    lifetime.current = {}
    let active = true
    let refreshing = false
    let gameRevision = 0
    const refresh = async (): Promise<void> => {
      if (refreshing || actionLock.current) return
      refreshing = true
      const version = ++statusVersion.current
      try {
        const next = await window.hexbuddy.getDiagnosticReportStatus()
        if (active && version === statusVersion.current) setStatus(next)
      } catch {
        if (active && version === statusVersion.current)
          setError('读取诊断报告状态失败，请稍后重试')
      } finally {
        refreshing = false
      }
    }
    const unsubscribe = window.hexbuddy.onGameStateUpdated((state) => {
      gameRevision++
      if (active)
        setInMatch(
          state.connectionMode === 'lcu-champ-select' || state.connectionMode === 'live-in-game'
        )
    })
    const initializeMatchState = async (): Promise<void> => {
      try {
        const diagnostics = await window.hexbuddy.getDiagnostics()
        if (active && gameRevision === 0)
          setInMatch(
            diagnostics.connectionMode === 'lcu-champ-select' ||
              diagnostics.connectionMode === 'live-in-game'
          )
      } catch {
        if (active && gameRevision === 0)
          setError('对局状态读取失败；服务端发送仍由主进程按局内规则控制')
      }
    }
    void refresh()
    void initializeMatchState()
    const timer = setInterval(() => void refresh(), 5000)
    return () => {
      active = false
      lifetime.current = null
      statusVersion.current++
      clearInterval(timer)
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!preview) return
    const timer = setTimeout(
      () => {
        invalidatePreview()
        setError('预览已过期，请重新预览并确认公开')
      },
      Math.max(0, preview.snapshot.expiresAt - Date.now())
    )
    return () => clearTimeout(timer)
  }, [preview])

  const perform = async (
    kind: Operation,
    failureMessage: string,
    action: (isActive: () => boolean) => Promise<void>
  ): Promise<void> => {
    if (actionLock.current || !lifetime.current) return
    const owner = lifetime.current
    const lock = {}
    const isActive = (): boolean => lifetime.current === owner
    actionLock.current = lock
    statusVersion.current++
    setOperation(kind)
    setError(null)
    try {
      await action(isActive)
    } catch {
      if (isActive()) {
        setError(failureMessage)
        onNotify(failureMessage)
      }
    } finally {
      if (actionLock.current === lock) actionLock.current = null
      if (isActive()) setOperation(null)
    }
  }

  const refreshAfterAction = async (isActive: () => boolean): Promise<void> => {
    if (!isActive()) return
    try {
      const next = await window.hexbuddy.getDiagnosticReportStatus()
      if (isActive()) setStatus(next)
    } catch {
      if (isActive()) setError('操作结果已保留，但待发状态刷新失败，请稍后查看')
    }
  }

  const patchAutomatic = (enabled: boolean): Promise<void> =>
    perform('preferences', '自动诊断设置保存失败，请检查当前开关状态后重试', async (isActive) => {
      if (!(await onPatchPref({ enableAutomaticDiagnostics: enabled }))) {
        if (isActive()) {
          setError('自动诊断设置保存失败，请重试')
          onNotify('自动诊断设置保存失败，请重试')
        }
        return
      }
      await refreshAfterAction(isActive)
    })

  const changeDescription = (value: string): void => {
    descriptionVersion.current++
    setDescription(value)
    invalidatePreview()
    setResult(null)
  }

  const changeConsent = (checked: boolean): void => {
    const next =
      checked === true &&
      previewRef.current !== null &&
      previewRef.current.snapshot.expiresAt > Date.now()
    consentRef.current = next
    setConsent(next)
  }

  const previewReport = (): Promise<void> =>
    perform('preview', '生成脱敏报告预览失败，请稍后重试', async (isActive) => {
      const version = descriptionVersion.current
      invalidatePreview()
      setResult(null)
      const snapshot = await window.hexbuddy.previewDiagnosticReport(description)
      if (!isActive() || version !== descriptionVersion.current) return
      if (snapshot.expiresAt <= Date.now()) throw new Error('Expired preview')
      const frozen = {
        snapshot,
        json: JSON.stringify(
          { description: snapshot.description, diagnostics: snapshot.diagnostics },
          null,
          2
        )
      }
      previewRef.current = frozen
      setPreview(frozen)
    })

  const acceptResult = (next: DiagnosticReportActionResult): void => {
    setResult(next)
    const message = next.queued
      ? '报告已加入待发队列，尚未确认创建 GitHub Issue。' + (next.message || '')
      : next.message || (next.ok ? '已收到报告处理回执' : '诊断报告操作失败，请重试')
    if (!next.ok && !next.queued) setError(message)
    onNotify(message)
  }

  const submitReport = (): Promise<void> =>
    perform('submit', '发送结果未确认，请检查待发状态后重试', async (isActive) => {
      const frozen = previewRef.current
      if (!frozen || !consentRef.current || frozen.snapshot.expiresAt <= Date.now()) {
        invalidatePreview()
        if (isActive()) setError('请先预览有效的报告并明确同意本次公开')
        return
      }
      const next = await window.hexbuddy.submitDiagnosticReport({
        reportId: frozen.snapshot.reportId,
        consent: true
      })
      if (!isActive()) return
      acceptResult(next)
      if (next.ok || next.queued) invalidatePreview()
      await refreshAfterAction(isActive)
    })

  const queueAction = (kind: 'flush' | 'clear'): Promise<void> =>
    perform(
      kind,
      kind === 'flush' ? '重试待发报告失败，请稍后重试' : '清空待发队列失败，请稍后重试',
      async (isActive) => {
        const next = await (kind === 'flush'
          ? window.hexbuddy.flushDiagnosticReports()
          : window.hexbuddy.clearDiagnosticReports())
        if (!isActive()) return
        acceptResult(next)
        if (kind === 'clear' && next.ok) invalidatePreview()
        await refreshAfterAction(isActive)
      }
    )

  const issueUrl = receiptUrl(!result?.queued && result?.ok ? result.issueUrl : undefined)
  const lastIssueUrl = receiptUrl(status?.lastIssueUrl)
  const openReceipt = (url: string): Promise<void> =>
    perform('open', '打开 GitHub Issue 回执失败，请稍后重试', async () => {
      const safeUrl = receiptUrl(url)
      if (!safeUrl) throw new Error('Invalid receipt URL')
      await window.hexbuddy.openExternal(safeUrl)
    })

  const busy = operation !== null || status?.isSending === true
  const canSubmit = preview !== null && preview.snapshot.expiresAt > Date.now() && consent && !busy
  return {
    status,
    description,
    preview,
    consent,
    operation,
    busy,
    error,
    result,
    inMatch,
    canSubmit,
    issueUrl,
    lastIssueUrl,
    patchAutomatic,
    changeDescription,
    changeConsent,
    previewReport,
    submitReport,
    retry: () => queueAction('flush'),
    clear: () => queueAction('clear'),
    openReceipt
  }
}
