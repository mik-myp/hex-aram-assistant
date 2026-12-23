import React, { useEffect, useState } from 'react'
import {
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
  const panelScale = Math.max(0.84, Math.min(1.18, hudUiScale))
  const horizontalInset = Math.min(12, clientEffective.width / 2)
  const panelWidth = Math.max(
    180,
    Math.min(252, clientEffective.width / panelScale - horizontalInset * 2)
  )
  const minLeft = clientEffective.x + horizontalInset
  const maxLeft = Math.max(
    minLeft,
    clientEffective.x + clientEffective.width - panelWidth * panelScale - horizontalInset
  )
  const minTop = clientEffective.y + 8
  // Reserve >= 150px bottom safe margin so bottom-right chat/mission/voice & WeGame buttons stay clear.
  const bottomSafeMargin = Math.max(112, Math.round((155 / 1080) * clientEffective.height))
  const maxTop = Math.max(minTop, clientEffective.y + clientEffective.height - bottomSafeMargin)

  const baseLeft = customPosition
    ? clientEffective.x + customPosition.x * clientEffective.width
    : maxLeft
  const baseTop = customPosition
    ? clientEffective.y + customPosition.y * clientEffective.height
    : clientEffective.y + (160 / 1080) * clientEffective.height

  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, baseLeft + (dragOffset?.dx ?? 0))))
  const top = Math.round(Math.max(minTop, Math.min(maxTop, baseTop + (dragOffset?.dy ?? 0))))
  const availablePx = Math.max(
    150,
    clientEffective.y + clientEffective.height - bottomSafeMargin - top
  )
  const maxHeight = Math.round(availablePx / panelScale)
  return { left, top, panelWidth, panelScale, maxHeight }
}

function formatSpellPair(ids: [number, number] | null | undefined): string {
  if (!ids) return '未读取'
  return `D:${SPELL_NAMES[ids[0]] ?? ids[0]} · F:${SPELL_NAMES[ids[1]] ?? ids[1]}`
}

export const HudChampSelectActionPanel: React.FC<HudChampSelectActionPanelProps> = ({
  experimentalPrefs,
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

  if (!hasAnyChampSelectExperimentalFeature(experimentalPrefs) || !experimentalPrefs) {
    return null
  }

  const canInstantSwap =
    (experimentalPrefs.enableBenchInstantSwap && experimentalPrefs.benchInstantSwapAcknowledged) ||
    (experimentalPrefs.enableBenchAutoSnipe && experimentalPrefs.benchAutoSnipeAcknowledged)
  const canAutoSnipe =
    experimentalPrefs.enableBenchAutoSnipe && experimentalPrefs.benchAutoSnipeAcknowledged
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

  const remainingSnipeSec =
    watchingExpiry !== null ? Math.max(0, Math.ceil((watchingExpiry - nowTs) / 1000)) : null
  const syncedThisHero = Boolean(myHeroId && flowState?.lastSyncedItemSetHeroId === myHeroId)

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
      className={`absolute z-30 pointer-events-none flex flex-col overflow-hidden rounded-lg border border-amber-400/50 bg-[#09101D]/96 text-[#F0E6D2] shadow-2xl ${
        collapsed ? 'px-2 py-1.5' : 'p-2'
      }`}
    >
      <div
        className={`flex items-center gap-1.5 ${collapsed ? '' : 'border-b border-white/10 pb-1.5'}`}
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
            className={`pointer-events-auto -ml-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#94A3B8] hover:bg-white/10 hover:text-[#E2C992] touch-none ${
              dragging ? 'cursor-grabbing text-[#E2C992]' : 'cursor-grab'
            }`}
            {...dragHandleProps}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        )}
        <strong className="truncate text-[12.5px] font-bold text-amber-200">选人操作</strong>
        <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[10px] font-semibold text-amber-200">
          实验性
        </span>
        {onToggleCollapsed && (
          <button
            type="button"
            data-hud-interactive="1"
            aria-label={collapsed ? '展开右侧选人操作面板' : '收起右侧选人操作面板'}
            aria-expanded={!collapsed}
            onClick={onToggleCollapsed}
            onMouseEnter={enterInteractive}
            onMouseLeave={leaveInteractive}
            className="pointer-events-auto ml-auto inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[#C8AA6E] hover:bg-white/10"
          >
            {collapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
          </button>
        )}
      </div>

      {!collapsed && (
        <div className="mt-1.5 flex-1 space-y-2 overflow-y-auto pr-0.5 text-[11px]">
          {!myHeroId ? (
            <div className="rounded border border-amber-400/30 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-100">
              请先在客户端点击完成开局选卡（2～3 选
              1），选定英雄后可启用替补席直换、盯防与备战同步。
            </div>
          ) : (
            <>
              {canInstantSwap && (
                <section className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px] text-[#94A3B8]">
                    <span className="flex items-center gap-1 font-semibold text-rose-200">
                      <Flame className="h-3 w-3 text-rose-400" />
                      备选席 · 点击 CD 内直换
                    </span>
                    <span className="text-[9.5px] text-rose-300/80">高风险</span>
                  </div>
                  {swappableIds.length > 0 ? (
                    <div className="grid grid-cols-2 gap-1">
                      {swappableIds.map((id) => {
                        const meta = heroes[id]
                        const busy = busyHeroId === id
                        return (
                          <button
                            key={`exp-swap-${id}`}
                            type="button"
                            data-hud-interactive="1"
                            data-hud-exp-swap={id}
                            disabled={Boolean(busyHeroId)}
                            onClick={() => onManualSwap(id)}
                            onMouseEnter={enterInteractive}
                            onMouseLeave={leaveInteractive}
                            className="pointer-events-auto flex items-center gap-1.5 rounded border border-white/12 bg-[#101A2C]/92 px-1.5 py-1 text-left hover:border-[#0AC8B9]/70 hover:bg-[#14243B] disabled:opacity-50 cursor-pointer"
                          >
                            {meta?.avatarUrl ? (
                              <img
                                src={meta.avatarUrl}
                                alt=""
                                className="h-5 w-5 shrink-0 rounded-sm object-cover"
                              />
                            ) : (
                              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm bg-white/10 text-[9px]">
                                {(meta?.name ?? id).slice(0, 1)}
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-[#F0E6D2]">
                                {busy ? '换用中…' : (meta?.name ?? id)}
                              </div>
                              {meta && meta.games > 0 && (
                                <div className="text-[10px] tabular-nums text-[#5CF2E5]">
                                  {(meta.smoothedWinRate * 100).toFixed(1)}%
                                </div>
                              )}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="text-[10.5px] text-[#64748B]">当前暂无可直换备选席英雄</div>
                  )}
                </section>
              )}

              {canAutoSnipe && (
                <section className="space-y-1 border-t border-white/10 pt-1.5">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="flex items-center gap-1 font-semibold text-rose-300">
                      <Crosshair className="h-3 w-3 text-rose-400" />
                      单目标一次性盯防抢
                    </span>
                    <span className="text-[9.5px] text-rose-300/90">极高风险</span>
                  </div>

                  {lockedWatchIds.length + allyWatchIds.length > 0 ? (
                    <div className="grid grid-cols-2 gap-1">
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
                            onClick={() => onStartSnipe(id, 'waiting')}
                            onMouseEnter={enterInteractive}
                            onMouseLeave={leaveInteractive}
                            className={`pointer-events-auto flex items-center gap-1 rounded border px-1.5 py-1 text-left cursor-pointer ${
                              active
                                ? 'border-rose-400 bg-rose-500/25 text-rose-100'
                                : 'border-white/12 bg-[#101A2C]/88 text-[#E2E8F0] hover:border-rose-400/60'
                            }`}
                          >
                            <Lock className="h-3 w-3 shrink-0 text-amber-300" />
                            <span className="truncate font-medium">{meta?.name ?? id}</span>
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
                            onClick={() => onStartSnipe(id, 'ally')}
                            onMouseEnter={enterInteractive}
                            onMouseLeave={leaveInteractive}
                            className={`pointer-events-auto flex items-center gap-1 rounded border px-1.5 py-1 text-left cursor-pointer ${
                              active
                                ? 'border-rose-400 bg-rose-500/25 text-rose-100'
                                : 'border-white/12 bg-[#101A2C]/88 text-[#E2E8F0] hover:border-rose-400/60'
                            }`}
                          >
                            <User className="h-3 w-3 shrink-0 text-sky-300" />
                            <span className="truncate font-medium">{meta?.name ?? id}</span>
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="text-[10.5px] text-[#64748B]">暂无锁定或队友持有英雄可盯防</div>
                  )}

                  {snipeTask?.status === 'watching' && snipeTask.targetHeroId && (
                    <div className="flex items-center justify-between gap-1.5 rounded border border-rose-400/60 bg-rose-500/18 px-2 py-1 text-[10.5px] text-rose-100">
                      <span className="truncate">
                        🎯 {heroes[snipeTask.targetHeroId]?.name ?? snipeTask.targetHeroId}
                        {snipeTask.targetKind === 'waiting'
                          ? ' · 解锁即抢'
                          : remainingSnipeSec !== null
                            ? ` · 剩 ${remainingSnipeSec}s`
                            : ' · 持续盯防'}
                      </span>
                      <button
                        type="button"
                        data-hud-interactive="1"
                        onClick={onCancelSnipe}
                        onMouseEnter={enterInteractive}
                        onMouseLeave={leaveInteractive}
                        className="pointer-events-auto shrink-0 rounded bg-black/30 px-1.5 py-0.5 text-[10px] hover:bg-black/50 cursor-pointer"
                      >
                        <X className="inline h-3 w-3" /> 取消
                      </button>
                    </div>
                  )}

                  {snipeTask &&
                    snipeTask.status !== 'idle' &&
                    snipeTask.status !== 'watching' &&
                    snipeTask.message && (
                      <div className="rounded bg-white/6 px-2 py-1 text-[10.5px] text-[#CBD5E1]">
                        {snipeTask.message}
                      </div>
                    )}
                </section>
              )}

              {(experimentalPrefs.enableSpellSync || experimentalPrefs.enableItemSets) && (
                <section className="space-y-1.5 border-t border-white/10 pt-1.5">
                  {experimentalPrefs.enableSpellSync && (
                    <div className="rounded border border-white/10 bg-[#0D1626]/90 p-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="text-[#94A3B8]">当前技能</span>
                        <span className="font-medium text-[#E2E8F0]">
                          {formatSpellPair(mySpellIds)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-[10.5px] text-[#5CF2E5]">
                          推荐：{recommendedSpellsLabel ?? '闪现 + 雪球'}（闪现
                          {experimentalPrefs.flashSlot}）
                        </span>
                        <button
                          type="button"
                          data-hud-interactive="1"
                          data-hud-exp-spells="1"
                          disabled={prepBusy === 'spells'}
                          onClick={onApplySpells}
                          onMouseEnter={enterInteractive}
                          onMouseLeave={leaveInteractive}
                          className="pointer-events-auto shrink-0 inline-flex items-center gap-0.5 rounded bg-[#0AC8B9]/25 border border-[#0AC8B9]/60 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#5CF2E5] hover:bg-[#0AC8B9]/35 disabled:opacity-50 cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          {prepBusy === 'spells' ? '同步中' : '一键同步'}
                        </button>
                      </div>
                    </div>
                  )}

                  {experimentalPrefs.enableItemSets && (
                    <div className="flex items-center justify-between gap-1.5 rounded border border-white/10 bg-[#0D1626]/90 p-1.5">
                      <div className="min-w-0 text-[10.5px]">
                        <div className="flex items-center gap-1 font-medium text-[#F0E6D2]">
                          <Package className="h-3 w-3 text-[#C8AA6E]" />
                          商店多套出装
                        </div>
                        <div className="truncate text-[10px] text-[#94A3B8]">
                          {syncedThisHero
                            ? `✓ 已写 ${flowState?.lastSyncedItemSetCount || 1} 套流派`
                            : experimentalPrefs.autoSyncItemSetsOnHeroChange
                              ? '切英雄自动同步'
                              : '未写入当前英雄'}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-hud-interactive="1"
                        data-hud-exp-items="1"
                        disabled={prepBusy === 'items'}
                        onClick={onSyncItemSets}
                        onMouseEnter={enterInteractive}
                        onMouseLeave={leaveInteractive}
                        className="pointer-events-auto shrink-0 inline-flex items-center gap-0.5 rounded bg-[#C8AA6E]/20 border border-[#C8AA6E]/55 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#E2C992] hover:bg-[#C8AA6E]/30 disabled:opacity-50 cursor-pointer"
                      >
                        {syncedThisHero && <Check className="h-3 w-3 text-emerald-300" />}
                        {prepBusy === 'items' ? '写入中' : syncedThisHero ? '重新写入' : '写入商店'}
                      </button>
                    </div>
                  )}
                </section>
              )}
            </>
          )}

          {feedbackText && (
            <div
              role="status"
              className="rounded border border-[#0AC8B9]/40 bg-[#08222D]/95 px-2 py-1 text-[10.5px] text-[#5CF2E5]"
            >
              {feedbackText}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
