import { pinyin } from 'pinyin-pro'

export const ARAMHEX_BASES = [
  'https://raw.githubusercontent.com/czgreat/aramhex-data/main',
  'https://cdn.jsdelivr.net/gh/czgreat/aramhex-data@main'
]

export const RARITY_FIX = {
  2078: 'gold'
}

const KEY_MAP = { 1: 'Q', 2: 'W', 3: 'E', 4: 'R' }

function isNonRetryableHttpError(err) {
  const match = err instanceof Error ? err.message.match(/^HTTP (\d+)/) : null
  if (!match) return false
  const status = Number(match[1])
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}

export async function fetchJsonWithFallback(
  urls,
  headers = {},
  {
    attemptsPerUrl = 4,
    timeoutMs = 25000,
    retryDelayMs = (attempt) => attempt * 1500,
    fetchImpl = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    warn = console.warn
  } = {}
) {
  let lastErr = null
  for (let attempt = 1; attempt <= attemptsPerUrl; attempt++) {
    let allNonRetryable = urls.length > 0
    for (const url of urls) {
      try {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers })
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
        return await res.json()
      } catch (err) {
        lastErr = err
        if (!isNonRetryableHttpError(err)) allNonRetryable = false
      }
    }
    if (allNonRetryable || attempt >= attemptsPerUrl) break
    const delay = typeof retryDelayMs === 'function' ? retryDelayMs(attempt) : retryDelayMs
    warn(
      `[fetch-seed] Attempt ${attempt}/${attemptsPerUrl} failed for ${urls[0]} (${lastErr instanceof Error ? lastErr.message : lastErr}); retrying in ${delay}ms...`
    )
    await sleep(delay)
  }
  throw lastErr
}

export function pyIndex(text) {
  const cleaned = String(text || '').replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
  if (!cleaned) return { full: '', initials: '' }
  return {
    full: pinyin(cleaned, { toneType: 'none', type: 'array' }).join('').toLowerCase(),
    initials: pinyin(cleaned, { pattern: 'first', toneType: 'none', type: 'array' })
      .join('')
      .toLowerCase()
  }
}

export function cleanAugmentDesc(rawDesc, dataValues = {}) {
  if (!rawDesc) return ''
  let text = rawDesc.replace(/<br\s*\/?>/gi, ' ').replace(/<\/?[^>]+>/g, '')

  text = text.replace(/@([A-Za-z0-9_]+)(\*100)?@/g, (_, key, mult100) => {
    const rawVal = dataValues[key]
    const val = Array.isArray(rawVal) ? rawVal[0] : rawVal
    if (typeof val === 'number') {
      const num = mult100 ? val * 100 : val
      return Number.isInteger(num) ? String(num) : Number(num.toFixed(1)).toString()
    }
    return '一定'
  })

  // Clean Riot inline icon tokens (%i:scaleCrit%, etc.) and leftover @Var@ placeholders
  text = text
    .replace(/%i:[A-Za-z0-9_]+%/g, '')
    .replace(/%%/g, '%')
    .replace(/@[A-Za-z0-9_.*+-]+@/g, '一定')
  return text.replace(/\s+/g, ' ').trim()
}

export function extractItemBrief(itemDesc = '', plaintext = '') {
  if (plaintext && plaintext.trim().length >= 4) return plaintext.trim()
  const lines = String(itemDesc)
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return ''

  // Separate stat lines (like "400生命值") from passive effect lines
  const statLines = lines.filter((l) => /^\d+%?\s*[\u4e00-\u9fa5]+$/.test(l))
  const effectLines = lines.filter((l) => !/^\d+%?\s*[\u4e00-\u9fa5]+$/.test(l) && l.length >= 6)

  if (effectLines.length > 0) {
    const firstSentence = effectLines[0].split(/[。；]/)[0]
    return firstSentence.length > 44 ? `${firstSentence.slice(0, 42)}…` : firstSentence
  }
  return statLines.slice(0, 3).join(' · ')
}

export function inferTags(name, desc, displayTags = []) {
  const combined = `${name} ${desc}`
  const tags = new Set()
  if (/暴击|珠光|无尽/.test(combined) || displayTags.includes('kCriticalStrike')) tags.add('crit')
  if (/灼烧|燃烧|炼狱|火上浇油|持续伤害|腐蚀/.test(combined)) tags.add('burn')
  if (/治疗|回复|全能吸血|生命偷取|续航/.test(combined) || displayTags.includes('kHealing'))
    tags.add('heal')
  if (/护盾/.test(combined)) tags.add('shield')
  if (/技能急速|冷却|刷新|缩减|尤里卡/.test(combined) || displayTags.includes('kCooldown'))
    tags.add('haste')
  if (
    !/巨人杀手|杀手/.test(name) &&
    (/歌利亚|泰坦|坚韧|双抗|护甲|魔抗|心之钢|不灭|星界躯体|坦克|最大生命值提高/.test(combined) ||
      displayTags.includes('kTank'))
  ) {
    tags.add('tank')
  }
  if (
    /攻击速度|普攻|攻击特效|双刀|射程|瞄准镜|巨人杀手/.test(combined) ||
    displayTags.includes('kAttackSpeed')
  ) {
    tags.add('onhit')
  }
  if (
    /移动速度|冲刺|雪球|位移|闪现|隐身|家园卫士|急急小子/.test(combined) ||
    displayTags.includes('kMovement')
  ) {
    tags.add('mobility')
  }
  return tags.size > 0 ? [...tags] : ['general']
}

export function computeTier(smoothedWr, pickRate, allHeroWrSorted) {
  const idx = allHeroWrSorted.findIndex((w) => smoothedWr >= w)
  const pct = idx === -1 ? 1 : idx / Math.max(1, allHeroWrSorted.length)
  const adjusted = pct - (pickRate > 0.01 ? 0.03 : 0)
  if (adjusted <= 0.12) return 'T0'
  if (adjusted <= 0.3) return 'T1'
  if (adjusted <= 0.62) return 'T2'
  if (adjusted <= 0.85) return 'T3'
  return 'T4'
}

export async function fetchHeroMlolExtras(heroIds) {
  const extras = new Map()
  const queue = [...heroIds]
  let failures = 0
  let abortUnreachable = false
  const workers = Array.from({ length: 16 }, async () => {
    while (queue.length > 0 && !abortUnreachable) {
      const hid = queue.shift()
      if (!hid) break
      try {
        const res = await fetch(
          `https://mlol.qt.qq.com/go/battle_info/odp_proxy/fuwen_hero_rank?championid=${hid}`,
          {
            headers: { Referer: 'https://101.qq.com/' },
            signal: AbortSignal.timeout(8000)
          }
        )
        if (!res.ok) {
          failures++
          if (extras.size === 0 && failures >= 16) abortUnreachable = true
          continue
        }
        const data = await res.json()
        const fv = data?.data?._fieldValues
        if (!fv) continue
        const firstVal = Object.values(fv)[0]
        if (typeof firstVal !== 'string') continue
        const inner = JSON.parse(firstVal)

        let skillOrder = ''
        if (inner.skill_json) {
          const skObj = JSON.parse(inner.skill_json)
          const qwe = skObj?.['1']?.qwe || ''
          const parts = qwe
            .split('&')
            .map((k) => KEY_MAP[k])
            .filter(Boolean)
          if (parts.length >= 2) {
            skillOrder = `主${parts[0]} · 副${parts[1]}`
          }
        }

        extras.set(hid, { skillOrder })
      } catch {
        failures++
        if (extras.size === 0 && failures >= 16) abortUnreachable = true
      }
    }
  })
  await Promise.all(workers)
  return extras
}
