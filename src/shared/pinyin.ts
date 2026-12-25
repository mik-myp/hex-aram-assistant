import { pinyin } from 'pinyin-pro'
import type { AugmentMeta } from './types'

export function toPinyinIndex(text: string): { full: string; initials: string } {
  const cleaned = text.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
  if (!cleaned) return { full: '', initials: '' }
  const full = pinyin(cleaned, { toneType: 'none', type: 'array' }).join('').toLowerCase()
  const initials = pinyin(cleaned, { pattern: 'first', toneType: 'none', type: 'array' })
    .join('')
    .toLowerCase()
  return { full, initials }
}

export function normalizeChineseText(input: string): string {
  return input
    .replace(/[\s·•:：,，.。!！?？'"“”‘’()（）[\]【】<>《》\-_/\\|0-9a-zA-Z%+]/g, '')
    .trim()
}

export function isTwoCharacterAugmentName(name: string | undefined): boolean {
  return normalizeChineseText(name ?? '').length === 2
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0)
  )
  for (let i = 0; i <= a.length; i++) dp[i][0] = i
  for (let j = 0; j <= b.length; j++) dp[0][j] = j

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost)
    }
  }
  return dp[a.length][b.length]
}

export function charBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const setA = new Set<string>()
  const setB = new Set<string>()
  for (let i = 0; i < a.length; i++) {
    setA.add(a[i])
    if (i < a.length - 1) setA.add(a.slice(i, i + 2))
  }
  for (let i = 0; i < b.length; i++) {
    setB.add(b[i])
    if (i < b.length - 1) setB.add(b.slice(i, i + 2))
  }
  let inter = 0
  for (const token of setA) {
    if (setB.has(token)) inter++
  }
  return (2 * inter) / (setA.size + setB.size)
}

function normalizeExactAugmentTitle(input: string): string {
  return input
    .trim()
    .replace(/\s+/g, '')
    .replace(/！/g, '!')
    .replace(/？/g, '?')
    .replace(/：/g, ':')
    .replace(/，/g, ',')
    .replace(/[—–−]/g, '-')
}

const SINGLE_SLOT_GENERIC_TAG_WORDS = new Set([
  '伤害',
  '伤宝',
  '作宝',
  '治疗',
  '护盾',
  '坦克',
  '暴击',
  '冷却',
  '攻速',
  '移动',
  '法力',
  '生命',
  '普攻',
  '特效',
  '防御',
  '增益',
  '控制',
  '经济',
  '综合',
  '辅助',
  '功能',
  '通用',
  '混合',
  '召唤',
  '攻击',
  '法术'
])

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  let pos = 0
  for (let i = 0; i < haystack.length && pos < needle.length; i++) {
    if (haystack[i] === needle[pos]) pos++
  }
  return pos === needle.length
}

export interface AugmentOcrMatchOptions {
  /** Single-card title crop recovery: permits bounded matching for 2-char names with minor OCR noise. */
  singleSlotRecovery?: boolean
}

/**
 * Match noisy OCR Chinese text lines/segments against the ~260 official Hextech augment dictionary.
 * Handles 1-2 OCR misrecognized homophone/lookalike characters (e.g. "珠光护乎" -> "珠光护手").
 */
export function matchAugmentsFromOcrText(
  ocrSegments: string[],
  augments: Record<string, AugmentMeta>,
  maxResults = 3,
  options?: AugmentOcrMatchOptions
): { matchedIds: string[]; confidence: number } {
  const singleSlotRecovery = options?.singleSlotRecovery === true
  const rawCatalog = Object.values(augments).map((aug) => {
    const colonIdx = Math.max(aug.name.indexOf('：'), aug.name.indexOf(':'))
    const colonSuffix = colonIdx >= 0 ? normalizeChineseText(aug.name.slice(colonIdx + 1)) : ''
    return {
      id: aug.id,
      name: aug.name,
      exact: normalizeExactAugmentTitle(aug.name),
      norm: normalizeChineseText(aug.name),
      py: aug.pinyinFull,
      colonSuffix
    }
  })
  const catalog = rawCatalog.map((item) => ({
    ...item,
    uniqueColonSuffix:
      item.colonSuffix.length >= 3 &&
      rawCatalog.every((other) => other.id === item.id || !other.norm.includes(item.colonSuffix))
        ? item.colonSuffix
        : ''
  }))

  const candidateScores = new Map<string, number>()

  for (const rawSeg of ocrSegments) {
    const rawLines = rawSeg.split(/[\r\n]+/)

    for (const rawLine of rawLines) {
      const exactLine = normalizeExactAugmentTitle(rawLine)
      if (exactLine) {
        for (const item of catalog) {
          if (item.exact && exactLine === item.exact) {
            const prev = candidateScores.get(item.id) ?? 0
            if (1.02 > prev) candidateScores.set(item.id, 1.02)
          }
        }
      }

      const line = normalizeChineseText(rawLine)
      if (line.length === 1) {
        // Rescue 1-character stem augments such as "邦！" when OCR drops or garbles the trailing "！".
        if (exactLine.length <= 3) {
          for (const item of catalog) {
            if (item.norm.length === 1 && line === item.norm) {
              const prev = candidateScores.get(item.id) ?? 0
              if (0.95 > prev) candidateScores.set(item.id, 0.95)
            }
          }
        }
        continue
      }
      if (line.length < 2) continue

      let lineMatched = false
      for (const item of catalog) {
        if (!item.norm) continue

        let score = 0
        if (line === item.norm) {
          score = 1.0
        } else if (item.norm.length === 2) {
          if (!singleSlotRecovery) {
            // Two-character titles occur frequently in combat/UI text; require a whole-line exact match on wide strips.
            continue
          }
          if (line.length <= 4 && line.includes(item.norm)) {
            score = 0.9
          } else if (line.length === 2 && levenshteinDistance(line, item.norm) === 1) {
            const wPy = toPinyinIndex(line).full
            if (wPy && item.py) {
              const pySim =
                1 - levenshteinDistance(wPy, item.py) / Math.max(wPy.length, item.py.length)
              if (pySim >= 0.72) score = 0.82
            }
          }
        } else if (line.includes(item.norm) && item.norm.length >= 3) {
          score = 0.94
        } else if (item.norm.includes(line) && line.length >= 3) {
          score = 0.86
        } else if (
          item.uniqueColonSuffix &&
          ((line.endsWith(item.uniqueColonSuffix) &&
            line.length >= item.uniqueColonSuffix.length + 1 &&
            line.length <= item.norm.length + 2) ||
            (singleSlotRecovery && line.includes(item.uniqueColonSuffix)))
        ) {
          // Rescue colon-prefixed augments when OCR garbles the 2-char prefix (e.g. "江西．风暴狂涌" -> "升级：风暴狂涌").
          score = 0.88
        } else if (item.norm.length >= 3) {
          // Sliding window over longer OCR line (skip fuzzy matching for 2-char names to avoid combat text false positives)
          const winLen = item.norm.length
          const windows: string[] = []
          if (line.length <= winLen + 2) {
            windows.push(line)
          } else {
            for (let k = 0; k <= line.length - winLen; k++) {
              windows.push(line.slice(k, k + winLen))
            }
          }

          for (const w of windows) {
            const maxLen = Math.max(w.length, item.norm.length)
            const dist = levenshteinDistance(w, item.norm)
            const editSim = 1 - dist / maxLen
            const biSim = charBigramSimilarity(w, item.norm)
            // Also check pinyin similarity for lookalike/homophone confusion
            let pySim = 0
            if (editSim >= 0.5 || biSim >= 0.5) {
              const wPy = toPinyinIndex(w).full
              if (wPy && item.py) {
                const pyDist = levenshteinDistance(wPy, item.py)
                pySim = 1 - pyDist / Math.max(wPy.length, item.py.length)
              }
            }
            let combined = editSim * 0.55 + biSim * 0.3 + pySim * 0.15
            // Rescue 4+ char exact-length titles with a single visual OCR lookalike substitution
            // (e.g. "神圣千预" -> "神圣干预", where 3/4 exact chars match but middle bigram drops to 0.714).
            if (
              line.length === item.norm.length &&
              item.norm.length >= 4 &&
              dist === 1 &&
              combined >= 0.65
            ) {
              combined = Math.max(combined, 0.74)
            }
            if (combined > score) score = combined
          }
        }

        if (score >= 0.72) {
          lineMatched = true
          const prev = candidateScores.get(item.id) ?? 0
          if (score > prev) candidateScores.set(item.id, score)
        }
      }

      // Single-slot recovery: if a 2-character augment had 1 visually-garbled character
      // (different pinyin, e.g. "盘流"/"洪流" -> "溢流") and uniquely matches a single 2-char
      // augment at the same character slot across the catalog, rescue it cleanly.
      if (singleSlotRecovery && !lineMatched && line.length === 2) {
        const uniqueLookalikes = catalog.filter(
          (item) =>
            item.norm.length === 2 &&
            levenshteinDistance(line, item.norm) === 1 &&
            (line[0] === item.norm[0] || line[1] === item.norm[1])
        )
        if (uniqueLookalikes.length === 1) {
          const hit = uniqueLookalikes[0]
          const prev = candidateScores.get(hit.id) ?? 0
          if (0.76 > prev) candidateScores.set(hit.id, 0.76)
          lineMatched = true
        }
      }

      // Single-slot recovery: rescue truncated 2-character distinctive fragments (e.g. "疾奔" -> "暗影疾奔",
      // "可破" -> "坚不可破", "倒倒" -> "将他们放倒倒倒") ONLY when the fragment is not a generic card tag
      // pill word and uniquely matches exactly one augment in the entire catalog.
      if (
        singleSlotRecovery &&
        !lineMatched &&
        line.length === 2 &&
        !SINGLE_SLOT_GENERIC_TAG_WORDS.has(line)
      ) {
        const uniqueSubstringHits = catalog.filter(
          (item) => item.norm.length >= 4 && item.norm.includes(line)
        )
        if (uniqueSubstringHits.length === 1) {
          const hit = uniqueSubstringHits[0]
          const prev = candidateScores.get(hit.id) ?? 0
          if (0.78 > prev) candidateScores.set(hit.id, 0.78)
          lineMatched = true
        }
      }

      // Single-slot recovery: rescue longer titles with dropped/garbled characters (e.g. "黎使者的坚" ->
      // "黎明使者的坚决") when either the entire line is an ordered subsequence of a unique longer title
      // or a 3-char slice uniquely identifies a single augment.
      if (singleSlotRecovery && !lineMatched && line.length >= 4) {
        const subseqHits = catalog.filter(
          (item) =>
            item.norm.length >= line.length + 1 &&
            item.norm.length <= line.length + 4 &&
            isOrderedSubsequence(line, item.norm)
        )
        if (subseqHits.length === 1) {
          const hit = subseqHits[0]
          const prev = candidateScores.get(hit.id) ?? 0
          if (0.8 > prev) candidateScores.set(hit.id, 0.8)
          lineMatched = true
        } else {
          const uniqueOwners = new Set<string>()
          for (let k = 0; k <= line.length - 3; k++) {
            const slice = line.slice(k, k + 3)
            const owners = catalog.filter((item) => item.norm.includes(slice))
            if (owners.length === 1) uniqueOwners.add(owners[0].id)
          }
          if (uniqueOwners.size === 1) {
            const [hitId] = [...uniqueOwners]
            const prev = candidateScores.get(hitId) ?? 0
            if (0.78 > prev) candidateScores.set(hitId, 0.78)
            lineMatched = true
          }
        }
      }
    }
  }

  const ranked = [...candidateScores.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxResults)
  if (ranked.length === 0) {
    return { matchedIds: [], confidence: 0 }
  }
  const avgConf = ranked.reduce((acc, [, s]) => acc + Math.min(1, s), 0) / ranked.length
  return {
    matchedIds: ranked.map(([id]) => id),
    confidence: Number(avgConf.toFixed(3))
  }
}

export function matchesSearchQuery(
  query: string,
  target: { name: string; pinyinFull: string; pinyinInitials: string; extraKeywords?: string }
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (target.name.toLowerCase().includes(q)) return true
  if (target.pinyinInitials.includes(q)) return true
  if (target.pinyinFull.includes(q)) return true
  if (target.extraKeywords && target.extraKeywords.toLowerCase().includes(q)) return true
  return false
}
