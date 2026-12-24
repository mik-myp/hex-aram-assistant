import React, { useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Flame,
  GripVertical,
  Lock,
  Package,
  Sparkles,
  User,
  X
} from 'lucide-react'
import { hasAnyChampSelectExperimentalFeature } from '@shared/experimentalTypes'
import type {
  BenchSnipeTargetKind,
  ExperimentalClientWritePreferences,
  ExperimentalFlowState,
  HeroMeta,
  HudAnchorPosition,
  WindowBoundsRect
} from '@shared/types'
import type { HudDragHandleProps, HudDragOffset } from '../useHudDraggable'

const SPELL_NAMES: Record<number, string> = {
  1: '净化',
  3: '虚弱',
  4: '闪现',
  6: '疾跑',
  7: '治疗',
  11: '惩戒',
  13: '清晰术',
  14: '引燃',
  21: '屏障',
  32: '雪球'
}

interface HudChampSelectActionPanelProps {
  experimentalPrefs?: ExperimentalClientWritePreferences
  /** True only in the offline HUD calibration dock so players can position the panel before enabling writes. */
  simulatorPreview?: boolean
  myHeroId: string | null
  benchHeroIds: string[]
  waitingBenchHeroIds: string[]
  teammateHeroIds: string[]
  mySpellIds?: [number, number] | null
  recommendedSpellsLabel?: string
  heroes: Record<string, HeroMeta>
  flowState?: ExperimentalFlowState
  clientEffective: WindowBoundsRect
  hudUiScale: number
  collapsed?: boolean
  onToggleCollapsed?: () => void
  customPosition?: HudAnchorPosition | null
  dragOffset?: HudDragOffset
  dragHandleProps?: HudDragHandleProps
  dragging?: boolean
  busyHeroId?: string | null
  prepBusy?: 'spells' | 'items' | null
  feedbackText?: string | null
  onManualSwap: (heroId: string) => void
  onStartSnipe: (heroId: string, kind: BenchSnipeTargetKind) => void
  onCancelSnipe: () => void
  onApplySpells: () => void
  onSyncItemSets: () => void
  enterInteractive?: () => void
  leaveInteractive?: () => void
}

export function computeChampSelectActionPanelCoords(
  clientEffective: WindowBoundsRect,
  hudUiScale: number,
  customPosition?: HudAnchorPosition | null,
  dragOffset?: HudDragOffset
): { left: number; top: number; panelWidth: number; panelScale: number; maxHeight: number } {
  const panelScale = Math.max(0.86, Math.min(1.18, Number((hudUiScale * 1.1).toFixed(3))))
  const horizontalInset = Math.min(12, clientEffective.width / 2)
  const panelWidth = Math.max(
    240,
    Math.min(332, Math.floor(clientEffective.width / panelScale - horizontalInset * 2))
  )
  const minLeft = clientEffective.x + horizontalInset
  const maxLeft = Math.max(
    minLeft,
    clientEffective.x + clientEffective.width - panelWidth * panelScale - horizontalInset
  )
  const minTop = clientEffective.y + 8
  // Reserve >= 150px bottom safe margin so bottom-right chat/mission/voice & WeGame buttons stay clear.
  const bottomSafeMargin = Math.max(118, Math.round((155 / 1080) * clientEffective.height))
  const maxTop = Math.max(minTop, clientEffective.y + clientEffective.height - bottomSafeMargin)

  const baseLeft = customPosition
    ? clientEffective.x + customPosition.x * clientEffective.width
    : maxLeft
  const baseTop = customPosition
    ? clientEffective.y + customPosition.y * clientEffective.height
    : clientEffective.y + (132 / 1080) * clientEffective.height

  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, baseLeft + (dragOffset?.dx ?? 0))))
  const top = Math.round(Math.max(minTop, Math.min(maxTop, baseTop + (dragOffset?.dy ?? 0))))
  const availablePx = Math.max(
    180,
    clientEffective.y + clientEffective.height - bottomSafeMargin - top
  )
  const maxHeight = Math.round(availablePx / panelScale)
  return { left, top, panelWidth, panelScale, maxHeight }
}

function spellName(id: number): string {
  return SPELL_NAMES[id] ?? String(id)
}

function formatSpellPair(ids: [number, number] | null | undefined): string {
  if (!ids) return '未读取'
  return `D:${spellName(ids[0])} · F:${spellName(ids[1])}`
}

function isSpellPairMatched(
  mySpellIds: [number, number] | null | undefined,
  recommendedLabel: string | undefined,
  flashSlot: 'D' | 'F'
): boolean {
  if (!mySpellIds || !recommendedLabel) return false
  const parts = recommendedLabel
    .split(/[+/、·]/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length < 2) return false
  const currentNames = [spellName(mySpellIds[0]), spellName(mySpellIds[1])]
  const containsAll = parts.every((part) => currentNames.includes(part))
  if (!containsAll) return false
  if (parts.includes('闪现')) {
    const flashIdx = flashSlot === 'D' ? 0 : 1
    return currentNames[flashIdx] === '闪现'
  }
  return true
}

function winRateTone(winRate: number): string {
  if (winRate >= 0.52) return 'text-[#5CF2E5]'
  if (winRate >= 0.5) return 'text-[#E2C992]'
  return 'text-[#94A3B8]'
}

function tierTone(tier: string): string {
  if (tier === 'T0') return 'bg-amber-400/25 text-amber-200 border-amber-300/45'
  if (tier === 'T1') return 'bg-[#0AC8B9]/20 text-[#5CF2E5] border-[#0AC8B9]/40'
  return 'bg-white/10 text-[#CBD5E1] border-white/15'
}

export const HudChampSelectActionPanel: React.FC<HudChampSelectActionPanelProps> = ({
  experimentalPrefs,
  simulatorPreview = false,
  myHeroId,
  benchHeroIds,
  waitingBenchHeroIds,
  teammateHeroIds,
  mySpellIds,
  recommendedSpellsLabel,
  heroes,
  flowState,
  clientEffective,
  hudUiScale,
  collapsed = false,
  onToggleCollapsed,
  customPosition,
  dragOffset,
  dragHandleProps,
  dragging = false,
  busyHeroId,
  prepBusy,
  feedbackText,
  onManualSwap,
  onStartSnipe,
  onCancelSnipe,
  onApplySpells,
  onSyncItemSets,
  enterInteractive,
  leaveInteractive
}) => {
  const [nowTs, setNowTs] = useState(() => Date.now())
  const snipeTask = flowState?.snipeTask
  const watchingExpiry = snipeTask?.status === 'watching' ? snipeTask.expiresAt : null

  useEffect(() => {
    if (!watchingExpiry) return
    const timer = setInterval(() => setNowTs(Date.now()), 500)
    return () => clearInterval(timer)
  }, [watchingExpiry])

  const liveEnabled =
    hasAnyChampSelectExperimentalFeature(experimentalPrefs) && Boolean(experimentalPrefs)
  if (!liveEnabled && !simulatorPreview) {
    return null
  }

  const canInstantSwap =
    simulatorPreview ||
    Boolean(
      experimentalPrefs &&
      ((experimentalPrefs.enableBenchInstantSwap &&
        experimentalPrefs.benchInstantSwapAcknowledged) ||
        (experimentalPrefs.enableBenchAutoSnipe && experimentalPrefs.benchAutoSnipeAcknowledged))
    )
  const canAutoSnipe =
    simulatorPreview ||
    Boolean(
      experimentalPrefs &&
      experimentalPrefs.enableBenchAutoSnipe &&
      experimentalPrefs.benchAutoSnipeAcknowledged
    )
  const showSpellSync = simulatorPreview || Boolean(experimentalPrefs?.enableSpellSync)
  const showItemSets = simulatorPreview || Boolean(experimentalPrefs?.enableItemSets)
  const flashSlot = experimentalPrefs?.flashSlot ?? 'F'

  const waitingSet = new Set(waitingBenchHeroIds)
  const swappableIds = [...new Set(benchHeroIds)].filter(
    (id) => id !== myHeroId && !waitingSet.has(id)
  )
  const lockedWatchIds = [...new Set(waitingBenchHeroIds)].filter((id) => id !== myHeroId)
  const allyWatchIds = [...new Set(teammateHeroIds)].filter(
    (id) => id !== myHeroId && !swappableIds.includes(id) && !lockedWatchIds.includes(id)
  )

  const { left, top, panelWidth, panelScale, maxHeight } = computeChampSelectActionPanelCoords(
    clientEffective,
    hudUiScale,
    customPosition,
    dragOffset
  )

  const myHero = myHeroId ? heroes[myHeroId] : undefined
  const remainingSnipeSec =
    watchingExpiry !== null ? Math.max(0, Math.ceil((watchingExpiry - nowTs) / 1000)) : null
  const syncedThisHero = Boolean(myHeroId && flowState?.lastSyncedItemSetHeroId === myHeroId)
  const effectiveRecSpells = recommendedSpellsLabel ?? '闪现 + 雪球'
  const spellsAlreadyMatched = isSpellPairMatched(mySpellIds, effectiveRecSpells, flashSlot)
  const watchingTargetMeta =
    snipeTask?.status === 'watching' && snipeTask.targetHeroId
      ? heroes[snipeTask.targetHeroId]
      : undefined

  return (
    <div
      data-hud-role="champ-select-action-panel"
      aria-label="选人右侧实验性交互面板"
      style={{
        left,
        top,
        width: panelWidth,
        maxHeight: collapsed ? undefined : maxHeight,
        transform: `scale(${panelScale})`,
        transformOrigin: 'top left'
      }}
      className="absolute z-30 pointer-events-none flex flex-col overflow-hidden rounded-xl border border-[#C8AA6E]/55 bg-[#08101D]/96 text-[#F0E6D2] shadow-[0_14px_38px_rgba(0,0,0,0.62)]"
    >
      {/* Fixed Header */}
      <div
        className={`flex items-center gap-1.5 bg-gradient-to-r from-[#111C30]/95 to-[#0A1221]/95 px-3 py-2 ${
          collapsed ? '' : 'border-b border-white/10'
        }`}
      >
        {dragHandleProps && (
          <button
            type="button"
            data-hud-interactive="1"
            data-hud-drag-handle="champ-select-action-panel"
            aria-label="拖动右侧选人操作面板（双击回正）"
            title="拖动调整位置（双击回正）"
            onMouseEnter={enterInteractive}
            onMouseLeave={leaveInteractive}
            className={`pointer-events-auto -ml-1 inline-flex h-6 w-5 shrink-0 items-center justify-center rounded text-[#94A3B8] hover:bg-white/10 hover:text-[#E2C992] touch-none ${
              dragging ? 'cursor-grabbing text-[#E2C992]' : 'cursor-grab'
            }`}
            {...dragHandleProps}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}

        <strong className="shrink-0 text-[14.5px] font-bold tracking-wide text-[#F0E6D2]">
          选人操作
        </strong>

        {myHero && (
          <span className="inline-flex min-w-0 items-center gap-1 rounded-md border border-white/12 bg-white/[0.06] px-1.5 py-0.5 text-[11.5px] text-[#E2C992]">
            {myHero.avatarUrl && (
              <img src={myHero.avatarUrl} alt="" className="h-3.5 w-3.5 rounded-sm object-cover" />
            )}
            <span className="truncate font-semibold">{myHero.name}</span>
          </span>
        )}

        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
            simulatorPreview && !liveEnabled
              ? 'bg-[#0AC8B9]/20 text-[#5CF2E5]'
              : 'bg-amber-500/20 text-amber-200'
          }`}
        >
          {simulatorPreview && !liveEnabled ? '校准预览' : '实验性'}
        </span>

        {collapsed && snipeTask?.status === 'watching' && snipeTask.targetHeroId && (
          <span className="shrink-0 rounded bg-rose-500/25 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-200">
            盯防中
          </span>
        )}

        {onToggleCollapsed && (
          <button
            type="button"
            data-hud-interactive="1"
            aria-label={collapsed ? '展开右侧选人操作面板' : '收起右侧选人操作面板'}
            aria-expanded={!collapsed}
            title={collapsed ? '展开右侧选人操作面板' : '收起右侧选人操作面板'}
            onClick={onToggleCollapsed}
            onMouseEnter={enterInteractive}
            onMouseLeave={leaveInteractive}
            className="pointer-events-auto ml-auto inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-[#C8AA6E] hover:bg-white/10"
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        )}
      </div>

      {!collapsed && (
        <>
          {/* Pinned Live Snipe Banner (always visible above scroll area while watching) */}
          {myHeroId && snipeTask?.status === 'watching' && snipeTask.targetHeroId && (
            <div className="border-b border-rose-400/35 bg-rose-950/75 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {watchingTargetMeta?.avatarUrl ? (
                    <img
                      src={watchingTargetMeta.avatarUrl}
                      alt=""
                      className="h-6 w-6 shrink-0 rounded border border-rose-300/60 object-cover"
                    />
                  ) : (
                    <Crosshair className="h-4 w-4 shrink-0 text-rose-300" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-[12.5px] font-bold text-rose-100">
                      盯防：{watchingTargetMeta?.name ?? snipeTask.targetHeroId}
                    </div>
                    <div className="text-[11px] text-rose-200/85 tabular-nums">
                      {snipeTask.targetKind === 'waiting'
                        ? '解锁即自动抢换'
                        : remainingSnipeSec !== null
                          ? `队友换出即抢 · 剩 ${remainingSnipeSec}s`
                          : '队友换出即抢 · 持续盯防'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  data-hud-interactive="1"
                  onClick={onCancelSnipe}
                  onMouseEnter={enterInteractive}
                  onMouseLeave={leaveInteractive}
                  className="pointer-events-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-300/45 bg-black/35 px-2 py-1 text-[11.5px] font-semibold text-rose-100 hover:bg-rose-500/30 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  取消
                </button>
              </div>
            </div>
          )}

          {/* Scrollable Middle Area: Opening Notice + Swap + Snipe */}
          <div className="flex-1 space-y-3 overflow-y-auto px-3 py-2.5 text-[13px]">
            {!myHeroId ? (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/12 p-3 text-[12.5px] leading-relaxed text-amber-100">
                请先在客户端完成开局选卡（2～3 选
                1），选定英雄后自动解锁替补席直换、单目标盯防与备战同步。
              </div>
            ) : (
              <>
                {canInstantSwap && (
                  <section className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-rose-100">
                        <Flame className="h-3.5 w-3.5 text-rose-400" />
                        备选席 · 点击 CD 内直换
                        {swappableIds.length > 0 && (
                          <span className="rounded bg-white/10 px-1.5 py-0.2 text-[10.5px] font-mono text-[#CBD5E1]">
                            {swappableIds.length}
                          </span>
                        )}
                      </span>
                      <span className="rounded border border-rose-400/35 bg-rose-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-200">
                        高风险
                      </span>
                    </div>

                    {swappableIds.length > 0 ? (
                      <div className="grid grid-cols-2 gap-1.5">
                        {swappableIds.map((id) => {
                          const meta = heroes[id]
                          const busy = busyHeroId === id
                          return (
                            <button
                              key={`exp-swap-${id}`}
                              type="button"
                              data-hud-interactive="1"
                              data-hud-exp-swap={id}
                              disabled={Boolean(busyHeroId) || simulatorPreview}
                              onClick={() => onManualSwap(id)}
                              onMouseEnter={enterInteractive}
                              onMouseLeave={leaveInteractive}
                              title={`点击立即换用 ${meta?.name ?? id}`}
                              className="group pointer-events-auto flex items-center gap-2 rounded-lg border border-white/14 bg-[#0F1B2E]/95 px-2 py-1.5 text-left transition-colors hover:border-[#0AC8B9]/80 hover:bg-[#142742] disabled:opacity-70 cursor-pointer"
                            >
                              {meta?.avatarUrl ? (
                                <img
                                  src={meta.avatarUrl}
                                  alt=""
                                  className="h-7.5 w-7.5 shrink-0 rounded-md border border-white/15 object-cover"
                                />
                              ) : (
                                <span className="inline-flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-md bg-white/10 text-[11px] font-bold text-[#E2C992]">
                                  {(meta?.name ?? id).slice(0, 1)}
                                </span>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1">
                                  <span className="truncate text-[12.5px] font-bold leading-tight text-[#F0E6D2]">
                                    {busy ? '换用中…' : (meta?.name ?? id)}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex items-center gap-1 text-[11px] leading-none">
                                  {meta?.tier && (
                                    <span
                                      className={`rounded border px-1 py-0.5 text-[9.5px] font-bold ${tierTone(meta.tier)}`}
                                    >
                                      {meta.tier}
                                    </span>
                                  )}
                                  {meta && meta.games > 0 ? (
                                    <span
                                      className={`font-bold tabular-nums ${winRateTone(meta.smoothedWinRate)}`}
                                    >
                                      {(meta.smoothedWinRate * 100).toFixed(1)}%
                                    </span>
                                  ) : (
                                    <span className="text-[#64748B]">直换</span>
                                  )}
                                </div>
                              </div>
                              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-[#64748B] transition-colors group-hover:text-[#5CF2E5]" />
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-2.5 py-2 text-[12px] text-[#64748B]">
                        当前暂无可直换备选席英雄
                      </div>
                    )}
                  </section>
                )}

                {canAutoSnipe && (
                  <section className="space-y-2 border-t border-white/10 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-rose-200">
                        <Crosshair className="h-3.5 w-3.5 text-rose-400" />
                        单目标一次性盯防抢
                      </span>
                      <span className="rounded border border-rose-500/45 bg-rose-500/20 px-1.5 py-0.5 text-[10.5px] font-semibold text-rose-200">
                        极高风险
                      </span>
                    </div>

                    {lockedWatchIds.length + allyWatchIds.length > 0 ? (
                      <div className="grid grid-cols-2 gap-1.5">
                        {lockedWatchIds.map((id) => {
                          const meta = heroes[id]
                          const active =
                            snipeTask?.status === 'watching' && snipeTask.targetHeroId === id
                          return (
                            <button
                              key={`exp-snipe-wait-${id}`}
                              type="button"
                              data-hud-interactive="1"
                              data-hud-exp-snipe={id}
                              aria-pressed={active}
                              disabled={simulatorPreview}
                              onClick={() =>
                                active ? onCancelSnipe() : onStartSnipe(id, 'waiting')
                              }
                              onMouseEnter={enterInteractive}
                              onMouseLeave={leaveInteractive}
                              title={
                                active ? '点击取消盯防' : `盯防待解锁备选席：${meta?.name ?? id}`
                              }
                              className={`pointer-events-auto flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer disabled:opacity-75 ${
                                active
                                  ? 'border-rose-400 bg-rose-500/25 text-rose-100 shadow-[0_0_12px_rgba(244,63,94,0.28)]'
                                  : 'border-white/14 bg-[#0F1B2E]/90 text-[#E2E8F0] hover:border-rose-400/65 hover:bg-[#1A1628]'
                              }`}
                            >
                              <div className="relative h-7.5 w-7.5 shrink-0">
                                {meta?.avatarUrl ? (
                                  <img
                                    src={meta.avatarUrl}
                                    alt=""
                                    className="h-7.5 w-7.5 rounded-md border border-amber-300/45 object-cover"
                                  />
                                ) : (
                                  <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-md bg-white/10 text-[11px] font-bold">
                                    {(meta?.name ?? id).slice(0, 1)}
                                  </span>
                                )}
                                <span className="absolute -bottom-1 -right-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#1C1408] border border-amber-400/70">
                                  <Lock className="h-2.5 w-2.5 text-amber-300" />
                                </span>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-[12.5px] font-bold leading-tight">
                                  {meta?.name ?? id}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1 text-[10.5px] leading-none">
                                  <span className="text-amber-300 font-medium">
                                    {active ? '点此取消' : '待解锁'}
                                  </span>
                                  {meta && meta.games > 0 && !active && (
                                    <span className="text-[#94A3B8] tabular-nums">
                                      {(meta.smoothedWinRate * 100).toFixed(0)}%
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          )
                        })}

                        {allyWatchIds.map((id) => {
                          const meta = heroes[id]
                          const active =
                            snipeTask?.status === 'watching' && snipeTask.targetHeroId === id
                          return (
                            <button
                              key={`exp-snipe-ally-${id}`}
                              type="button"
                              data-hud-interactive="1"
                              data-hud-exp-snipe={id}
                              aria-pressed={active}
                              disabled={simulatorPreview}
                              onClick={() => (active ? onCancelSnipe() : onStartSnipe(id, 'ally'))}
                              onMouseEnter={enterInteractive}
                              onMouseLeave={leaveInteractive}
                              title={
                                active
                                  ? '点击取消盯防'
                                  : `盯防队友英雄：${meta?.name ?? id}（换出即抢）`
                              }
                              className={`pointer-events-auto flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer disabled:opacity-75 ${
                                active
                                  ? 'border-rose-400 bg-rose-500/25 text-rose-100 shadow-[0_0_12px_rgba(244,63,94,0.28)]'
                                  : 'border-white/14 bg-[#0F1B2E]/90 text-[#E2E8F0] hover:border-rose-400/65 hover:bg-[#1A1628]'
                              }`}
                            >
                              <div className="relative h-7.5 w-7.5 shrink-0">
                                {meta?.avatarUrl ? (
                                  <img
                                    src={meta.avatarUrl}
                                    alt=""
                                    className="h-7.5 w-7.5 rounded-md border border-sky-300/45 object-cover"
                                  />
                                ) : (
                                  <span className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-md bg-white/10 text-[11px] font-bold">
                                    {(meta?.name ?? id).slice(0, 1)}
                                  </span>
                                )}
                                <span className="absolute -bottom-1 -right-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#0A192A] border border-sky-400/70">
                                  <User className="h-2.5 w-2.5 text-sky-300" />
                                </span>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-[12.5px] font-bold leading-tight">
                                  {meta?.name ?? id}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1 text-[10.5px] leading-none">
                                  <span className="text-sky-300 font-medium">
                                    {active ? '点此取消' : '队友'}
                                  </span>
                                  {meta && meta.games > 0 && !active && (
                                    <span className="text-[#94A3B8] tabular-nums">
                                      {(meta.smoothedWinRate * 100).toFixed(0)}%
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-white/10 bg-black/20 px-2.5 py-2 text-[12px] text-[#64748B]">
                        暂无锁定或队友持有英雄可盯防
                      </div>
                    )}

                    {snipeTask &&
                      snipeTask.status !== 'idle' &&
                      snipeTask.status !== 'watching' &&
                      snipeTask.message && (
                        <div className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] text-[#CBD5E1]">
                          {snipeTask.message}
                        </div>
                      )}
                  </section>
                )}
              </>
            )}
          </div>

          {/* Pinned Bottom L1 Prep Footer (Spells + Item Sets always accessible without scrolling) */}
          {myHeroId && (showSpellSync || showItemSets) && (
            <div className="border-t border-white/12 bg-[#070E19]/98 px-3 py-2.5 space-y-2">
              {showSpellSync && (
                <div className="rounded-lg border border-white/10 bg-[#0D1728]/95 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[12px]">
                        <span className="text-[#94A3B8]">技能</span>
                        <span className="truncate font-semibold text-[#E2E8F0]">
                          {formatSpellPair(mySpellIds)}
                        </span>
                        {experimentalPrefs?.autoSyncSpellsOnHeroChange && (
                          <span className="inline-flex shrink-0 items-center rounded bg-[#0AC8B9]/18 px-1 py-0.5 text-[10px] font-semibold text-[#5CF2E5]">
                            自动
                          </span>
                        )}
                        {spellsAlreadyMatched && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/20 px-1 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <Check className="h-2.5 w-2.5" />
                            已一致
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] text-[#5CF2E5]">
                        推荐：{effectiveRecSpells}（闪现 {flashSlot}）
                      </div>
                    </div>

                    <button
                      type="button"
                      data-hud-interactive="1"
                      data-hud-exp-spells="1"
                      disabled={prepBusy === 'spells' || simulatorPreview}
                      onClick={onApplySpells}
                      onMouseEnter={enterInteractive}
                      onMouseLeave={leaveInteractive}
                      className={`pointer-events-auto shrink-0 inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[12px] font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                        spellsAlreadyMatched
                          ? 'border-white/15 bg-white/[0.06] text-[#CBD5E1] hover:border-[#0AC8B9]/60 hover:text-[#5CF2E5]'
                          : 'border-[#0AC8B9]/75 bg-[#0AC8B9]/25 text-[#5CF2E5] hover:bg-[#0AC8B9]/38'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {prepBusy === 'spells'
                        ? '同步中'
                        : spellsAlreadyMatched
                          ? '重同步'
                          : '一键同步'}
                    </button>
                  </div>
                </div>
              )}

              {showItemSets && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0D1728]/95 px-2.5 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#F0E6D2]">
                      <Package className="h-3.5 w-3.5 text-[#C8AA6E] shrink-0" />
                      <span>商店多套出装</span>
                      {syncedThisHero && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/20 px-1 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <Check className="h-2.5 w-2.5" />
                          {flowState?.lastSyncedItemSetCount || 1} 套
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[#94A3B8]">
                      {syncedThisHero
                        ? `已写入当前英雄（${experimentalPrefs?.focusItemSetByDefault === false ? 'WeGame 在前' : 'HexBuddy 在前'}）`
                        : experimentalPrefs?.autoSyncItemSetsOnHeroChange
                          ? `切换英雄自动更新（${experimentalPrefs?.focusItemSetByDefault === false ? 'WeGame 在前' : 'HexBuddy 在前'}）`
                          : '点击写入当前英雄多套流派'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-hud-interactive="1"
                    data-hud-exp-items="1"
                    disabled={prepBusy === 'items' || simulatorPreview}
                    onClick={onSyncItemSets}
                    onMouseEnter={enterInteractive}
                    onMouseLeave={leaveInteractive}
                    className={`pointer-events-auto shrink-0 inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[12px] font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                      syncedThisHero
                        ? 'border-white/15 bg-white/[0.06] text-[#E2C992] hover:border-[#C8AA6E]/65 hover:bg-[#C8AA6E]/20'
                        : 'border-[#C8AA6E]/70 bg-[#C8AA6E]/24 text-[#F0D9A8] hover:bg-[#C8AA6E]/38'
                    }`}
                  >
                    {prepBusy === 'items' ? '写入中' : syncedThisHero ? '重新写入' : '写入商店'}
                  </button>
                </div>
              )}
            </div>
          )}

          {feedbackText && (
            <div
              role="status"
              className="border-t border-[#0AC8B9]/35 bg-[#08222D]/96 px-3 py-1.5 text-[11.5px] font-medium text-[#5CF2E5]"
            >
              {feedbackText}
            </div>
          )}
        </>
      )}
    </div>
  )
}
