import { CATALOG_NAMES } from 'virtual:hexbuddy-catalog'

export function formatDateTime(ts: number | string | null | undefined): string {
  if (!ts) return '-'
  const date = typeof ts === 'number' ? new Date(ts) : new Date(ts)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  })
}

export function formatShortDay(dayKey: string): string {
  return dayKey.length >= 10 ? dayKey.slice(5) : dayKey
}

export function formatUptime(sec: number): string {
  if (sec < 60) return `${sec}s`
  const days = Math.floor(sec / 86400)
  const hours = Math.floor((sec % 86400) / 3600)
  const mins = Math.floor((sec % 3600) / 60)
  if (days > 0) return `${days}天 ${hours}小时`
  if (hours > 0) return `${hours}小时 ${mins}分`
  return `${mins}分钟`
}

export const CATEGORY_LABELS: Record<string, string> = {
  'unclean-exit': '异常退出',
  'renderer-crash': '渲染进程崩溃',
  'uncaught-exception': '主进程未捕获异常',
  'unhandled-rejection': '未处理 Promise 异常',
  'user-report': '用户主动反馈'
}

export const STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  resolved: '已解决',
  ignored: '已忽略'
}

export const STYLE_LABELS: Record<string, string> = {
  ap: '法强 AP',
  ad_crit: '暴击射手',
  ad_lethality: '穿甲爆发',
  onhit: '特效攻速',
  bruiser: '重装战士',
  tank: '纯肉坦克',
  support: '软辅增益',
  assassin: '刺客切入'
}

export function heroLabel(heroId: string): string {
  return CATALOG_NAMES.heroes[heroId] ?? `英雄 #${heroId}`
}

export function itemLabel(itemId: string): string {
  return CATALOG_NAMES.items[itemId] ?? `装备 #${itemId}`
}

export function augmentLabel(augmentId: string): string {
  return CATALOG_NAMES.augments[augmentId] ?? `海克斯 #${augmentId}`
}

export function styleLabel(style: string): string {
  return STYLE_LABELS[style] ?? style
}

export function resolveHeroQueryToIds(query: string): Set<string> | null {
  const q = query.trim().toLowerCase()
  if (!q) return null
  const matched = new Set<string>()
  for (const [id, name] of Object.entries(CATALOG_NAMES.heroes)) {
    if (id.includes(q) || name.toLowerCase().includes(q)) {
      matched.add(id)
    }
  }
  if (/^\d+$/.test(q)) matched.add(q)
  return matched
}
