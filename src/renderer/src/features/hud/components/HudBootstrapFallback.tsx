import React from 'react'
import { BookOpen, X } from 'lucide-react'

interface HudBootstrapFallbackProps {
  message: string | null
  onRetry: () => void
  onOpenMain: () => void
  onHideHud: () => void
}

export const HudBootstrapFallback: React.FC<HudBootstrapFallbackProps> = ({
  message,
  onRetry,
  onOpenMain,
  onHideHud
}) => (
  <div className="pointer-events-none fixed inset-0 text-xs text-[#AEBCD0]">
    <div
      role={message ? 'alert' : 'status'}
      data-hud-interactive="1"
      className="pointer-events-auto absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-[#0B1424]/95 border border-white/15 pl-3 pr-1.5 py-1 flex items-center gap-2"
    >
      <span>{message ?? 'HUD 数据载入中…'}</span>
      {message && (
        <button
          type="button"
          onClick={onRetry}
          title="重试 HUD 初始化"
          className="px-1.5 py-0.5 rounded hover:bg-white/10 text-[#5CF2E5] cursor-pointer"
        >
          重试
        </button>
      )}
      <button
        type="button"
        onClick={onOpenMain}
        title="打开主窗口检查数据"
        className="px-1.5 py-0.5 rounded hover:bg-white/10 text-[#E2C992] cursor-pointer inline-flex items-center gap-1"
      >
        <BookOpen className="w-3 h-3" />
        打开主窗口
      </button>
      <button
        type="button"
        onClick={onHideHud}
        title="隐藏 HUD"
        aria-label="隐藏 HUD"
        className="p-0.5 rounded-full hover:bg-white/15 text-[#94A3B8] cursor-pointer"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  </div>
)
