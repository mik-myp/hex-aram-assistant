export function formatDataTimestamp(value: string | null | undefined): string {
  if (!value) return '暂无时间记录'
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return '暂无时间记录'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short'
  }).format(timestamp)
}
