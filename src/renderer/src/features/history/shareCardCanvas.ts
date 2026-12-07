import type { ShareCardInput } from './historyPresentation'
import { formatDate, formatDuration, recordKda, resultLabel, shareAssetUrls } from './historyPresentation'

const GOLD = '#C8AA6E'
const WHITE = '#F0E6D2'
const MUTED = '#95A5BB'
const FONT = '"Microsoft YaHei", "PingFang SC", sans-serif'
type Assets = Record<string, string | null>

function loadImage(dataUrl: string | null | undefined): Promise<HTMLImageElement | null> {
  // Never put a remote URL on a canvas, even if a malformed bridge response includes one.
  if (!dataUrl || dataUrl.length > 710_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return Promise.resolve(null)
  return new Promise(resolve => {
    const image = new Image()
    let settled = false
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return
      settled = true; clearTimeout(timer); image.onload = null; image.onerror = null
      resolve(value)
    }
    const timer = setTimeout(() => { image.src = ''; finish(null) }, 1500)
    image.onload = () => finish(image.naturalWidth > 0 ? image : null)
    image.onerror = () => finish(null)
    image.src = dataUrl
  })
}

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color = WHITE, width = 600, bold = false): void {
  ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`; ctx.fillStyle = color
  let fitted = value
  while (fitted.length > 1 && ctx.measureText(fitted).width > width) fitted = fitted.slice(0, -1)
  if (fitted !== value) fitted = `${fitted.slice(0, -1)}…`
  ctx.fillText(fitted, x, y)
}

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, border = '#354054', fill = '#0C1523'): void {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 8)
  ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = border; ctx.stroke()
}

function icon(ctx: CanvasRenderingContext2D, image: HTMLImageElement | null | undefined, name: string,
  x: number, y: number, size: number, border = GOLD): void {
  panel(ctx, x, y, size, size, border, '#192335')
  ctx.save(); ctx.beginPath(); ctx.roundRect(x + 3, y + 3, size - 6, size - 6, Math.min(7, size / 4)); ctx.clip()
  try {
    if (image) ctx.drawImage(image, x + 3, y + 3, size - 6, size - 6)
    else {
      ctx.textAlign = 'center'
      text(ctx, name.slice(0, 1) || '·', x + size / 2, y + size * 0.68, size * 0.42, GOLD, size, true)
    }
  } catch { /* A failed decoder remains a local badge. */
    ctx.textAlign = 'center'; text(ctx, name.slice(0, 1) || '·', x + size / 2, y + size * 0.68, size * 0.42, GOLD, size, true)
  } finally { ctx.restore() }
}

function drawCard(ctx: CanvasRenderingContext2D, input: ShareCardInput, images: Map<string, HTMLImageElement | null>): void {
  const { record, heroes, augments, items, recap } = input
  const hero = heroes[record.heroId], won = record.result === 'win', lost = record.result === 'loss'
  const outcomeColor = won ? '#59C8A5' : lost ? '#D88487' : '#7BAFDE'
  const background = ctx.createRadialGradient(720, 90, 20, 480, 270, 700)
  background.addColorStop(0, '#101B2E'); background.addColorStop(1, '#070B12')
  ctx.fillStyle = background; ctx.fillRect(0, 0, 960, 540)
  ctx.strokeStyle = GOLD; ctx.lineWidth = 1; ctx.strokeRect(12.5, 12.5, 935, 515)
  ctx.strokeStyle = '#514B3C'; ctx.strokeRect(18.5, 18.5, 923, 503)
  ctx.fillStyle = outcomeColor; ctx.fillRect(30, 19, 900, 3)
  // Restrained hexagonal geometry under the content.
  ctx.strokeStyle = '#C8AA6E12'
  for (let x = 330; x < 950; x += 88) {
    ctx.beginPath()
    for (let i = 0; i <= 6; i++) {
      const angle = i * Math.PI / 3
      const px = x + Math.cos(angle) * 55, py = 440 + Math.sin(angle) * 55
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
    }
    ctx.stroke()
  }
  text(ctx, '海斗战绩  /  MATCH RECAP', 38, 57, 13, GOLD, 500, true)
  text(ctx, recap?.headline ?? '海斗战绩存档', 38, 91, 25, WHITE, 850, true)
  ctx.strokeStyle = '#C8AA6E40'; ctx.beginPath(); ctx.moveTo(292, 112); ctx.lineTo(292, 477); ctx.stroke()
  icon(ctx, images.get(hero?.avatarUrl), hero?.name ?? '英雄', 52, 120, 132)
  text(ctx, hero?.name ?? `英雄 #${record.heroId}`, 40, 285, 26, WHITE, 235, true)
  panel(ctx, 40, 303, 104, 31, `${outcomeColor}88`, '#11202B')
  text(ctx, resultLabel(record.result), 51, 325, 15, outcomeColor, 85, true)
  text(ctx, recordKda(record), 40, 373, 27, WHITE, 235, true)
  text(ctx, `Lv.${record.finalLevel}  ·  ${formatDuration(record.durationSec)}`, 40, 402, 14, MUTED, 235)
  text(ctx, `Patch ${record.patch ?? '未记录'}`, 40, 435, 13, GOLD, 235)
  text(ctx, record.routeTitle ?? record.playstyleMode ?? '海克斯大乱斗', 40, 460, 14, MUTED, 235)
  text(ctx, '本局海克斯强化', 317, 125, 13, GOLD, 600, true)
  const picks = record.pickedAugmentIds.slice(0, 6)
  if (!picks.length) text(ctx, '本局未记录海克斯 · 保留真实战绩', 317, 180, 15, MUTED)
  picks.forEach((id, i) => {
    const augment = augments[id], col = i % 3, row = Math.floor(i / 3), x = 317 + col * 204, y = 141 + row * 65
    const color = augment?.rarity === 'prismatic' ? '#B99CEB' : augment?.rarity === 'gold' ? '#C8AA6E' : '#AAB9CA'
    panel(ctx, x, y, 194, 55, `${color}80`)
    icon(ctx, images.get(augment?.iconUrl ?? ''), augment?.name ?? '海', x + 8, y + 8, 38, color)
    text(ctx, augment?.name ?? `海克斯 #${id}`, x + 55, y + 25, 13, WHITE, 132, true)
    text(ctx, augment?.rarity === 'prismatic' ? '棱彩' : augment?.rarity === 'gold' ? '黄金' : augment?.rarity === 'silver' ? '白银' : '品阶未记录', x + 55, y + 43, 10, color, 130)
  })
  text(ctx, '最终成装', 317, 289, 13, GOLD, 600, true)
  for (let i = 0; i < 6; i++) {
    const id = record.finalItemIds[i], item = items[id], x = 317 + i * 62
    icon(ctx, images.get(item?.iconUrl ?? ''), item?.name ?? (id ? '装' : '·'), x, 305, 50, '#786847')
  }
  text(ctx, '赛后复盘', 317, 389, 13, GOLD, 600, true)
  const tags = recap?.tags.slice(0, 3) ?? []
  tags.forEach((tag, i) => {
    const y = 404 + i * 25, color = tag.tone === 'warn' ? '#DAA19B' : tag.tone === 'highlight' ? GOLD : '#9BBECD'
    ctx.fillStyle = color; ctx.fillRect(318, y + 2, 3, 13)
    text(ctx, tag.label === '黄金连招达成' || tag.label === '心愿卡实战命中' ? `${tag.label} · ${tag.detail}` : tag.label,
      329, y + 14, 13, color, 582, true)
  })
  if (!tags.length) text(ctx, '仅展示本局已归档信息', 317, 426, 13, MUTED)
  ctx.strokeStyle = '#C8AA6E40'; ctx.beginPath(); ctx.moveTo(38, 485); ctx.lineTo(922, 485); ctx.stroke()
  text(ctx, formatDate(record.endedAt), 38, 509, 12, MUTED, 300)
  ctx.textAlign = 'right'
  text(ctx, 'HexBuddy 海斗军师 · 纯只读开源助手', 920, 509, 12, '#A69776', 550)
  ctx.textAlign = 'left'
}

/** A fixed 2× backing surface keeps exports sharp and independent of the monitor DPI. */
export async function renderMatchShareCardDataUrl(input: ShareCardInput, assetDataUrls: Assets): Promise<string> {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1920; canvas.height = 1080
    const ctx = canvas.getContext('2d')
    if (!ctx) return ''
    ctx.scale(2, 2)
    const images = new Map(await Promise.all(shareAssetUrls(input).map(async url => [url, await loadImage(assetDataUrls[url])] as const)))
    drawCard(ctx, input, images)
    return canvas.toDataURL('image/png')
  } catch { return '' } // The dialog reports an unavailable canvas; image failures use local badges above.
}
