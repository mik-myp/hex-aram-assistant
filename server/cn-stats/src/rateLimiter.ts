import { isIP } from 'node:net'
import type { IncomingMessage } from 'node:http'

export class RateLimiter {
  private entries = new Map<string, number[]>()
  private maxRequests: number
  constructor(maxRequests = 30) {
    this.maxRequests = maxRequests
  }
  allow(ip: string, now = Date.now()): boolean {
    for (const [key, times] of this.entries)
      if ((times.at(-1) ?? 0) <= now - 3_600_000) this.entries.delete(key)
    const times = (this.entries.get(ip) ?? []).filter((t) => t > now - 3_600_000)
    if (times.length >= this.maxRequests || (!this.entries.has(ip) && this.entries.size >= 10_000))
      return false
    times.push(now)
    this.entries.set(ip, times)
    return true
  }
  clear(): void {
    this.entries.clear()
  }
}
export function requestIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const real = req.headers['x-real-ip'],
      forwarded = req.headers['x-forwarded-for']
    const value =
      typeof real === 'string'
        ? real
        : typeof forwarded === 'string'
          ? forwarded.split(',').at(-1)?.trim()
          : null
    if (value && isIP(value)) return value
  }
  return (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '')
}
