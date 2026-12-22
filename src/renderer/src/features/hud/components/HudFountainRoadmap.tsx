import React, { useRef, useState } from 'react'
import type { ItemMeta, OverlayOpacityMode, TacticalAdvice } from '@shared/types'
import { resolveFountainSurface } from '../hudConstants'
import { HudFountainItemStrip } from './HudFountainItemStrip'

interface HudFountainRoadmapProps {
  advice: TacticalAdvice
  items: Record<string, ItemMeta>
  opacityMode: OverlayOpacityMode
  maxHeight: number
  enterInteractive: () => void
  leaveInteractive: () => void
}

export const HudFountainRoadmap: React.FC<HudFountainRoadmapProps> = ({
  advice,
  items,
  opacityMode,
  maxHeight,
  enterInteractive,
  leaveInteractive
}) => {
  const [routeError, setRouteError] = useState('')
  const [changingRoute, setChangingRoute] = useState(false)
  const routeLock = useRef(false)
  const routes = advice.availableArchetypes?.filter((route) => route.isRealPath) ?? []
  const tags: { label: string; reason: string }[] = advice.dynamicBuildPlan
    .filter((step) => !step.owned && ['重伤克制', '打坦穿透', '防秒抗性'].includes(step.sourceTag))
    .map((step) => ({ label: step.sourceTag, reason: step.reason }))
  if ((advice.threatRadar.enemyShieldThreat ?? 0) >= 2) {
    tags.unshift({ label: '留意破盾', reason: '敌方护盾较多' })
  }
  if (advice.anvilFocus?.highlightInFountain) {
    tags.unshift({
      label: `铁砧：${advice.anvilFocus.primary}`,
      reason: `${advice.anvilFocus.reason}；次选${advice.anvilFocus.secondary}；${advice.anvilFocus.avoid ?? ''}`
    })
  }
  const uniqueTags = tags
    .filter((tag, index) => tags.findIndex((other) => other.label === tag.label) === index)
    .slice(0, 3)
  const setRoute = async (id: string | null): Promise<void> => {
    if (routeLock.current) return
    routeLock.current = true
    setChangingRoute(true)
    setRouteError('')
    try {
      await window.hexbuddy.setArchetype(id)
    } catch {
      setRouteError('切换路线失败，请重试')
    } finally {
      routeLock.current = false
      setChangingRoute(false)
    }
  }
  return (
    <div
      data-hud-role="shopping-panel"
      data-hud-capture-mask="1"
      data-hud-interactive="1"
      onMouseEnter={enterInteractive}
      onMouseLeave={leaveInteractive}
      style={{ maxHeight: Math.min(180, maxHeight) }}
      className={`pointer-events-auto mt-1.5 w-[440px] max-w-[90vw] overflow-hidden rounded-lg border p-2.5 shadow-xl space-y-2 ${resolveFountainSurface(opacityMode)}`}
    >
      <HudFountainItemStrip advice={advice} items={items} />
      <div
        data-hud-role="fountain-key-tags"
        className="flex h-6 min-w-0 items-center gap-1 overflow-hidden text-[9px] text-amber-200"
      >
        {uniqueTags
          .filter((tag) => !advice.fountainRationale || tag.label.startsWith('铁砧'))
          .map((tag) => (
            <span
              key={tag.label}
              title={tag.reason}
              data-hud-role={tag.label.startsWith('铁砧') ? 'stat-anvil-focus' : undefined}
              className="min-w-0 truncate rounded border border-amber-300/30 px-1 py-0.5"
            >
              {tag.label}
            </span>
          ))}
        {advice.fountainRationale && (
          <span
            data-hud-role="fountain-rationale"
            title={advice.fountainRationale.detail ?? advice.fountainRationale.text}
            className={
              advice.fountainRationale.kind === 'counter'
                ? 'min-w-0 flex-1 truncate text-amber-200'
                : 'min-w-0 flex-1 truncate text-[#5CF2E5]'
            }
          >
            {advice.fountainRationale.text}
          </span>
        )}
      </div>
      {(routes.length > 0 || advice.activeArchetypeId || advice.route.pivotSuggestion) && (
        <div
          className="flex h-6 items-center gap-1 overflow-hidden text-[9px]"
          aria-label="快速切换流派"
        >
          <button
            type="button"
            disabled={changingRoute}
            onClick={() => void setRoute(null)}
            className={`rounded border px-1.5 py-0.5 cursor-pointer ${!advice.activeArchetypeId ? 'border-[#5CF2E5] text-[#5CF2E5]' : 'border-white/15'}`}
          >
            自动
          </button>
          {routes.map((route) => (
            <button
              key={route.id}
              type="button"
              disabled={changingRoute}
              title={route.itemPivotTip}
              onClick={() => void setRoute(route.id)}
              className={`truncate rounded border px-1.5 py-0.5 cursor-pointer ${route.id === advice.activeArchetypeId ? 'border-[#C8AA6E] text-[#E2C992]' : 'border-white/15'}`}
            >
              {route.title}
            </button>
          ))}
          {advice.route.pivotSuggestion &&
            !routes.some((route) => route.id === advice.route.pivotSuggestion!.routeId) && (
              <button
                type="button"
                disabled={changingRoute}
                title={advice.route.pivotSuggestion.reason}
                onClick={() => void setRoute(advice.route.pivotSuggestion!.routeId)}
                className="truncate text-amber-200 cursor-pointer"
              >
                {advice.route.pivotSuggestion.title}
              </button>
            )}
        </div>
      )}
      {routeError && (
        <p role="alert" className="text-[9px] text-rose-200">
          {routeError}
        </p>
      )}
    </div>
  )
}
