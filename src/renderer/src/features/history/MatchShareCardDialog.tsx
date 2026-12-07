import React from 'react'
import { Copy, Download, ImageIcon, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { ShareCardInput } from './historyPresentation'
import { useMatchShareCard } from './useMatchShareCard'

interface Props {
  input: ShareCardInput
  onClose: () => void
  onNotify: (message: string) => void
}
/** Mounted by the main history workspace only; the HUD never mounts this dialog. */
export const MatchShareCardDialog: React.FC<Props> = ({ input, onClose, onNotify }) => {
  const { preview, phase, action, perform } = useMatchShareCard(input, onNotify)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
      <div className="px-5 pt-5 pb-4 border-b border-primary/20">
        <DialogTitle className="flex items-center gap-2"><ImageIcon className="size-4 text-primary" />天胡战绩卡</DialogTitle>
        <DialogDescription className="mt-1.5">只呈现本局已归档信息，离线时自动使用暗金首字徽章。</DialogDescription>
      </div>
      <div className="p-5">
        {phase === 'ready' && <img src={preview} alt="本局海斗战绩卡预览" className="w-full aspect-video rounded-md border border-primary/30" />}
        {phase === 'loading' && <div role="status" className="aspect-video flex items-center justify-center gap-2 bg-[#070B12] rounded-md text-sm text-muted-foreground">
          <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" />正在绘制战绩卡…
        </div>}
        {phase === 'error' && <p role="alert" className="p-8 text-sm text-rose-300">当前无法生成图片，请关闭后重试。</p>}
        <div className="flex flex-wrap justify-between items-center gap-3 mt-4">
          <p className="text-xs text-muted-foreground">16:9 高清 PNG · 不包含账号与昵称</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={phase !== 'ready' || action !== null} onClick={() => void perform('copy')}>
              {action === 'copy' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Copy />}复制图片到剪贴板
            </Button>
            <Button disabled={phase !== 'ready' || action !== null} onClick={() => void perform('save')}>
              {action === 'save' ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Download />}保存为 PNG
            </Button>
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
