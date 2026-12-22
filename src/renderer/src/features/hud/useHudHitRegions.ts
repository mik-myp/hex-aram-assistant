import { useEffect } from 'react'

export function useHudHitRegions(onHostResize: (size: { w: number; h: number }) => void): void {
  useEffect(() => {
    document.body.style.backgroundColor = 'transparent'
    let rafId = 0
    let lastRectsKey = ''
    let lastMasksKey = ''

    const syncHudRects = (): void => {
      const nodes = document.querySelectorAll<HTMLElement>('[data-hud-interactive="1"]')
      const rects: Array<{ x: number; y: number; width: number; height: number }> = []
      nodes.forEach((el) => {
        const r = el.getBoundingClientRect()
        if (r.width >= 4 && r.height >= 4) {
          rects.push({
            x: Math.round(r.x),
            y: Math.round(r.y),
            width: Math.round(r.width),
            height: Math.round(r.height)
          })
        }
      })
      const key = rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(';')
      if (key !== lastRectsKey) {
        lastRectsKey = key
        window.hexbuddy.setHudInteractiveRects(rects)
      }

      const maskRects: Array<{
        xRatio: number
        yRatio: number
        widthRatio: number
        heightRatio: number
      }> = []
      document.querySelectorAll<HTMLElement>('[data-hud-capture-mask="1"]').forEach((el) => {
        const r = el.getBoundingClientRect()
        const left = Math.max(0, r.left)
        const top = Math.max(0, r.top)
        const right = Math.min(window.innerWidth, r.right)
        const bottom = Math.min(window.innerHeight, r.bottom)
        if (right - left < 2 || bottom - top < 2) return
        maskRects.push({
          xRatio: left / Math.max(1, window.innerWidth),
          yRatio: top / Math.max(1, window.innerHeight),
          widthRatio: (right - left) / Math.max(1, window.innerWidth),
          heightRatio: (bottom - top) / Math.max(1, window.innerHeight)
        })
      })
      const maskKey = maskRects
        .map((r) => `${r.xRatio},${r.yRatio},${r.widthRatio},${r.heightRatio}`)
        .join(';')
      if (maskKey !== lastMasksKey) {
        lastMasksKey = maskKey
        window.hexbuddy.setHudCaptureMaskRects(maskRects)
      }
    }

    const syncHostSize = (): void => onHostResize({ w: window.innerWidth, h: window.innerHeight })

    const scheduleSync = (): void => {
      if (rafId) return
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        syncHudRects()
      })
    }

    const onResize = (): void => {
      syncHostSize()
      scheduleSync()
    }
    const mo = new MutationObserver(scheduleSync)
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-hud-interactive', 'data-hud-capture-mask', 'style', 'class']
    })
    const ro = new ResizeObserver(() => {
      syncHostSize()
      scheduleSync()
    })
    ro.observe(document.body)
    window.addEventListener('resize', onResize)
    document.body.addEventListener('transitionend', scheduleSync)
    syncHostSize()
    scheduleSync()

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      mo.disconnect()
      ro.disconnect()
      window.removeEventListener('resize', onResize)
      document.body.removeEventListener('transitionend', scheduleSync)
      window.hexbuddy.setHudInteractiveRects([])
      window.hexbuddy.setHudCaptureMaskRects([])
      window.hexbuddy.setHudInteractive(false)
    }
  }, [onHostResize])
}
