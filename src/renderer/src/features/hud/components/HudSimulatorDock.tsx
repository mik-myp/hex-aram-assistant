import React, { useEffect, useRef, useState } from 'react'
import { ImagePlus, Monitor, RotateCcw, Ruler, Trash2, Users } from 'lucide-react'
import { clamp, SIMULATOR_RESOLUTION_PRESETS } from '@shared/layoutGeometry'
import type { GameLiveState, HeroMeta } from '@shared/types'
import { TEN_BENCH_TEST_IDS } from '../hudConstants'
import type { CustomScreenshotState } from '../useHudSession'

export const HudSimulatorDock: React.FC<{
  gameState: GameLiveState
  heroes: Record<string, HeroMeta>
  isChampSelect: boolean
  hostSize: { w: number; h: number }
  simPresetId: string
  setSimPresetId: (id: string) => void
  showWireframe: boolean
  setShowWireframe: React.Dispatch<React.SetStateAction<boolean>>
  customScreenshot: CustomScreenshotState | null
  setCustomScreenshot: React.Dispatch<React.SetStateAction<CustomScreenshotState | null>>
  setOcrBusy: (v: boolean) => void
  hudScale: number
  showSlotRefresh: boolean
  setShowSlotRefresh: React.Dispatch<React.SetStateAction<boolean>>
  simActionPanelPreview?: boolean
  setSimActionPanelPreview?: React.Dispatch<React.SetStateAction<boolean>>
  offsetX: number
  offsetY: number
  enterInteractive: () => void
  leaveInteractive: () => void
}> = ({
  gameState,
  heroes,
  isChampSelect,
  hostSize,
  simPresetId,
  setSimPresetId,
  showWireframe,
  setShowWireframe,
  customScreenshot,
  setCustomScreenshot,
  setOcrBusy,
  hudScale,
  showSlotRefresh,
  setShowSlotRefresh,
  simActionPanelPreview = true,
  setSimActionPanelPreview,
  offsetX,
  offsetY,
  enterInteractive,
  leaveInteractive
}) => {
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [saveError, setSaveError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadSeqRef = useRef(0)
  useEffect(
    () => () => {
      uploadSeqRef.current++
    },
    []
  )
  const controlClass =
    'shrink-0 px-2 py-1 rounded-full text-[11px] bg-white/8 hover:bg-white/15 text-[#F0E6D2] cursor-pointer disabled:opacity-40'
  const saveScale = (delta: number): void => {
    const next = Number(clamp(hudScale + delta, 0.8, 1.3).toFixed(2))
    setSaveError('')
    void window.hexbuddy
      .savePrefs({ hudScale: next })
      .catch(() => setSaveError('HUD 大小保存失败，请重试'))
  }
  const clearScreenshot = (): void => {
    uploadSeqRef.current++
    setOcrBusy(false)
    setCustomScreenshot(null)
    setShowWireframe(true)
  }

  const handleToggleFullBenchTest = (): void => {
    const isFull = gameState.benchHeroIds.length >= 8
    const targetIds = isFull
      ? TEN_BENCH_TEST_IDS.slice(0, 4).filter((id) => heroes[id])
      : TEN_BENCH_TEST_IDS.filter((id) => heroes[id])
    window.hexbuddy.updateSimulatorState({ benchHeroIds: targetIds })
  }

  const subsetCount = !gameState.myHeroId ? (gameState.subsetHeroIds?.length ?? 0) : 0
  const handleSetChampSelectMode = (mode: 'picked' | 'subset-2' | 'subset-3'): void => {
    if (mode === 'picked') {
      const heroId = heroes['54'] ? '54' : Object.keys(heroes)[0] || null
      void window.hexbuddy.updateSimulatorState({
        myHeroId: heroId,
        subsetHeroIds: []
      })
      return
    }
    const pool = ['101', '54', '222', '99', '1'].filter((id) => heroes[id])
    const desired = mode === 'subset-3' ? pool.slice(0, 3) : pool.slice(0, 2)
    void window.hexbuddy.updateSimulatorState({
      myHeroId: null,
      subsetHeroIds: desired
    })
  }

  const handleResetAllPositions = (): void => {
    void window.hexbuddy.savePrefs({
      hudOffsetX: 0,
      hudOffsetY: 0,
      hudLiveTopBarPos: null,
      hudChampTopBarPos: null,
      hudChampBriefPos: null,
      hudChampSubsetPos: null,
      hudChampActionPanelPos: null
    })
  }

  const handleNudgeOffset = (dx: number, dy: number, reset = false): void => {
    if (reset) {
      window.hexbuddy.savePrefs({ hudOffsetX: 0, hudOffsetY: 0 })
      return
    }
    const nx = Number(clamp(offsetX + dx, -8, 8).toFixed(1))
    const ny = Number(clamp(offsetY + dy, -8, 8).toFixed(1))
    window.hexbuddy.savePrefs({ hudOffsetX: nx, hudOffsetY: ny })
  }

  const handleUploadScreenshot = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0]
    if (!file) return
    const seq = ++uploadSeqRef.current
    const reader = new FileReader()
    reader.onerror = () => {
      if (seq !== uploadSeqRef.current) return
      setOcrBusy(false)
      setCustomScreenshot(null)
    }
    reader.onload = () => {
      if (seq !== uploadSeqRef.current) return
      const dataUrl = String(reader.result || '')
      const img = new Image()
      img.onerror = () => {
        if (seq !== uploadSeqRef.current) return
        setOcrBusy(false)
        setCustomScreenshot(null)
      }
      img.onload = async () => {
        if (seq !== uploadSeqRef.current) return
        const w = img.naturalWidth || 1920
        const h = img.naturalHeight || 1080
        setShowWireframe(false)
        setCustomScreenshot({
          url: dataUrl,
          width: w,
          height: h,
          name: file.name,
          ocrSummary: '正在执行窄带标题 OCR 识别...'
        })
        setOcrBusy(true)
        try {
          const ocrRes = await window.hexbuddy.recognizeImageOcr(dataUrl)
          if (seq !== uploadSeqRef.current) return
          setCustomScreenshot((prev) =>
            prev
              ? {
                  ...prev,
                  ocrSummary:
                    ocrRes.matchedAugmentIds.length > 0
                      ? `OCR 识别命中 ${ocrRes.matchedAugmentIds.length} 张海克斯 (${ocrRes.elapsedMs}ms)`
                      : '未检出三选一文字（可切至对应场景比对坐标框）'
                }
              : null
          )
        } catch {
          if (seq !== uploadSeqRef.current) return
          setCustomScreenshot((prev) =>
            prev ? { ...prev, ocrSummary: '截图 OCR 识别失败，可重新导入重试' } : null
          )
        } finally {
          if (seq === uploadSeqRef.current) setOcrBusy(false)
        }
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  return (
    <div
      data-hud-interactive="1"
      onMouseEnter={enterInteractive}
      onMouseLeave={leaveInteractive}
      className="pointer-events-auto fixed bottom-2.5 left-1/2 -translate-x-1/2 z-50 px-3 py-2 rounded-2xl bg-[#09111F]/96 border border-[#C8AA6E]/50 shadow-2xl flex flex-col gap-2 max-w-[96vw]"
    >
      <div className="flex items-center gap-2 whitespace-nowrap overflow-x-auto">
        <strong className="text-[11px] text-[#E2C992] shrink-0">HUD 位置校准</strong>
        <div className="flex items-center gap-1 shrink-0">
          {(
            [
              { key: 'champ-select', label: '选人替补席' },
              { key: 'level-7-pick', label: '局内三选一' },
              { key: 'fountain-buy', label: '阵亡泉水出装' }
            ] as const
          ).map((scene) => (
            <button
              key={scene.key}
              type="button"
              onClick={() => {
                void window.hexbuddy.setSimulator(scene.key)
              }}
              className={
                controlClass +
                (gameState.simulatorScene === scene.key
                  ? ' bg-[#C8AA6E] text-[#070B12] font-bold'
                  : '')
              }
            >
              {scene.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-0.5 shrink-0 border-l border-white/15 pl-2">
          {[
            { label: '←', title: '向左微调', dx: -0.5, dy: 0 },
            { label: '→', title: '向右微调', dx: 0.5, dy: 0 },
            { label: '↑', title: '向上微调', dx: 0, dy: -0.5 },
            { label: '↓', title: '向下微调', dx: 0, dy: 0.5 }
          ].map((direction) => (
            <button
              key={direction.label}
              type="button"
              aria-label={direction.title}
              className={controlClass}
              onClick={() => handleNudgeOffset(direction.dx, direction.dy)}
            >
              {direction.label}
            </button>
          ))}
          <span className="text-[10px] text-[#94A3B8] px-1">
            {offsetX}%, {offsetY}%
          </span>
          <button
            type="button"
            className={controlClass}
            onClick={() => handleNudgeOffset(0, 0, true)}
          >
            <RotateCcw className="inline w-3 h-3 mr-0.5" />
            归零
          </button>
        </div>
        <div
          className="flex items-center gap-1 shrink-0 border-l border-white/15 pl-2"
          aria-label="HUD 大小"
        >
          <button
            type="button"
            aria-label="缩小 HUD"
            className={controlClass}
            disabled={hudScale <= 0.8}
            onClick={() => saveScale(-0.05)}
          >
            -
          </button>
          <span className="text-[11px] text-[#E2C992] tabular-nums">
            {Math.round(hudScale * 100)}%
          </span>
          <button
            type="button"
            aria-label="放大 HUD"
            className={controlClass}
            disabled={hudScale >= 1.3}
            onClick={() => saveScale(0.05)}
          >
            +
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleUploadScreenshot}
          className="hidden"
        />
        {customScreenshot ? (
          <button
            type="button"
            onClick={clearScreenshot}
            className={controlClass}
            title={customScreenshot.ocrSummary || customScreenshot.name}
          >
            <Trash2 className="inline w-3 h-3 mr-1" />
            清除截图 ({customScreenshot.width}×{customScreenshot.height})
          </button>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={controlClass}
          >
            <ImagePlus className="inline w-3 h-3 mr-1" />
            导入游戏截图校准
          </button>
        )}
        <button
          type="button"
          aria-expanded={advancedOpen}
          className={controlClass}
          onClick={() => setAdvancedOpen((value) => !value)}
        >
          高级调试
        </button>
        <button
          type="button"
          className={controlClass}
          onClick={handleResetAllPositions}
          title="同时重置全部浮窗拖拽位置与坐标偏移"
        >
          <RotateCcw className="inline w-3 h-3 mr-0.5" />
          重置全部浮窗
        </button>
        <button
          type="button"
          className={controlClass + ' bg-[#0AC8B9]/20 text-[#5CF2E5]'}
          onClick={() => {
            leaveInteractive()
            void window.hexbuddy.setSimulator('off')
            void window.hexbuddy.toggleMiniOverlay(false)
          }}
        >
          完成校准
        </button>
      </div>
      {isChampSelect && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-1.5 text-[11px]">
          <span className="text-[#94A3B8]">选人态预览：</span>
          {(
            [
              { key: 'picked', label: '已选英雄（速览+替补席）', active: subsetCount === 0 },
              { key: 'subset-2', label: '开局 2 选 1 卡片', active: subsetCount === 2 },
              { key: 'subset-3', label: '开局 3 选 1 卡片', active: subsetCount >= 3 }
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => handleSetChampSelectMode(item.key)}
              className={
                controlClass +
                (item.active
                  ? ' bg-[#0AC8B9]/30 text-[#5CF2E5] font-bold border border-[#0AC8B9]/60'
                  : '')
              }
            >
              {item.label}
            </button>
          ))}
          {setSimActionPanelPreview && (
            <button
              type="button"
              onClick={() => setSimActionPanelPreview((prev) => !prev)}
              className={
                controlClass +
                (simActionPanelPreview
                  ? ' bg-amber-500/20 text-amber-200 border border-amber-400/50'
                  : '')
              }
            >
              右侧操作面板预览：{simActionPanelPreview ? '开' : '关'}
            </button>
          )}
        </div>
      )}
      {advancedOpen && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2">
          {isChampSelect && (
            <button type="button" className={controlClass} onClick={handleToggleFullBenchTest}>
              <Users className="inline w-3 h-3 mr-1" />
              10 槽满替补压测：{gameState.benchHeroIds.length >= 8 ? '开' : '关'}
            </button>
          )}
          <button
            type="button"
            className={controlClass}
            onClick={() => setShowWireframe((value) => !value)}
          >
            <Ruler className="inline w-3 h-3 mr-1" />
            参考坐标线框: {showWireframe ? '开' : '关'}
          </button>
          <button
            type="button"
            className={controlClass}
            onClick={() => setShowSlotRefresh((value) => !value)}
          >
            单槽刷新测试按钮: {showSlotRefresh ? '开' : '关'}
          </button>
          <div className="flex flex-wrap items-center gap-1 text-[10px] text-[#94A3B8]">
            <Monitor className="w-3 h-3" />
            <span>分辨率模拟预设</span>
            <button
              type="button"
              className={controlClass}
              onClick={() => {
                clearScreenshot()
                setSimPresetId('native')
              }}
            >
              当前屏幕 ({hostSize.w}×{hostSize.h})
            </button>
            {SIMULATOR_RESOLUTION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                title={preset.label}
                className={
                  controlClass +
                  (!customScreenshot && simPresetId === preset.id ? ' text-[#5CF2E5]' : '')
                }
                onClick={() => {
                  clearScreenshot()
                  setSimPresetId(preset.id)
                }}
              >
                {preset.shortLabel}
              </button>
            ))}
          </div>
        </div>
      )}
      {saveError && (
        <p role="alert" className="text-[11px] text-rose-200">
          {saveError}
        </p>
      )}
    </div>
  )
}
