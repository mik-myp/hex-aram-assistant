import type {
  AugmentHeroFit,
  AugmentPartnerDetail,
  AugmentPivotBuild,
  AugmentReverseDetail,
  AugmentVerdict,
  HeroAugmentComboCard,
  HeroAugmentStat,
  HeroDetailGuide,
  SeedBundle,
  StageAugmentStat
} from '@shared/types'
import { deriveHeroArchetypes } from './archetypeBuilder'
import { findGoldenPartnersForAugment } from '../ai/augmentCombos'
import { smoothWinRate } from '@shared/statistics'
import { cnRate } from './cnPriorCalibration'

export { computeBenchSuggestions } from './benchScoring'
export { smoothWinRate } from '@shared/statistics'

const BAYES_K = 300
const MIN_AUGMENT_SAMPLE = 3000
const SCALING_QUEST_RE =
  /任务|层数|永久|无限叠加|心之钢|金币|发育|每击杀|每参与|叠层|成长|每阵亡|每回合/
const LATE_SPIKE_RE =
  /珠光护手|巨人杀手|玻璃大炮|终极刷新|终极唤醒|双刀流|虚幻武器|杀戮时间|暴击律动|物法皆修|注魔|全凭身法|裁决使|灵魂虹吸|无尽之刃|暴击率|每拥有.*件|每件成装|终极技能|大招|斩杀/

function classifyStageBias(name: string, desc: string): 'early' | 'late' | 'neutral' {
  const text = `${name} ${desc}`
  if (SCALING_QUEST_RE.test(text)) return 'early'
  if (LATE_SPIKE_RE.test(text)) return 'late'
  return 'neutral'
}

type GlobalStageLiftMap = Map<
  string,
  Partial<Record<'1' | '2' | '3' | '4', { games: number; lift: number }>>
>
const globalStageLiftCache = new WeakMap<SeedBundle, GlobalStageLiftMap>()

function getGlobalStageLifts(bundle: SeedBundle): GlobalStageLiftMap {
  const cached = globalStageLiftCache.get(bundle)
  if (cached) return cached
  const acc = new Map<string, Record<'1' | '2' | '3' | '4', [number, number]>>()
  for (const heroStages of Object.values(bundle.heroAugmentStages ?? {})) {
    for (const stage of ['1', '2', '3', '4'] as const) {
      for (const row of heroStages?.[stage] ?? []) {
        const [augId, games, wins] = row
        if (!hasValidCounts(games, wins)) continue
        let entry = acc.get(augId)
        if (!entry) {
          entry = { '1': [0, 0], '2': [0, 0], '3': [0, 0], '4': [0, 0] }
          acc.set(augId, entry)
        }
        entry[stage][0] += games
        entry[stage][1] += wins
      }
    }
  }
  const result: GlobalStageLiftMap = new Map()
  for (const [augId, stages] of acc.entries()) {
    let totalG = 0
    let totalW = 0
    for (const stage of ['1', '2', '3', '4'] as const) {
      totalG += stages[stage][0]
      totalW += stages[stage][1]
    }
    if (totalG < 80) continue
    const baseWr = totalW / totalG
    const lifts: Partial<Record<'1' | '2' | '3' | '4', { games: number; lift: number }>> = {}
    for (const stage of ['1', '2', '3', '4'] as const) {
      const [g, w] = stages[stage]
      if (g >= 40) {
        const stageWr = smoothWinRate(w, g, baseWr, 120)
        const lift = Math.max(-0.04, Math.min(0.04, stageWr - baseWr))
        lifts[stage] = { games: g, lift }
      }
    }
    if (Object.keys(lifts).length > 0) result.set(augId, lifts)
  }
  globalStageLiftCache.set(bundle, result)
  return result
}

function hasValidCounts(games: number, wins: number): boolean {
  return (
    Number.isSafeInteger(games) &&
    games > 0 &&
    Number.isSafeInteger(wins) &&
    wins >= 0 &&
    wins <= games
  )
}

const SPELL_NAMES: Record<string, string> = {
  '1': '净化',
  '3': '虚弱',
  '4': '闪现',
  '6': '疾跑',
  '7': '治疗',
  '11': '惩戒',
  '13': '清晰术',
  '14': '引燃',
  '21': '屏障',
  '32': '雪球'
}

export function classifyAugmentVerdict(
  deltaWr: number,
  games: number,
  rankIndex: number,
  lowSample = false
): { verdict: AugmentVerdict; label: string } {
  const isLowSample = lowSample || games < MIN_AUGMENT_SAMPLE
  if (deltaWr <= -0.032 && games >= 220) {
    return { verdict: 'TRAP', label: '避坑 · 胜率倒挂' }
  }
  if (
    !isLowSample &&
    ((deltaWr >= 0.042 && games >= MIN_AUGMENT_SAMPLE) || (rankIndex < 3 && deltaWr >= 0.028))
  ) {
    return { verdict: 'S+', label: 'S+ 单卡观测较高' }
  }
  if (deltaWr >= 0.018) {
    return { verdict: 'S', label: isLowSample ? 'S 单卡参考（低样本）' : 'S 单卡观测较高' }
  }
  if (deltaWr >= -0.008) {
    return { verdict: 'A', label: 'A 单卡参考' }
  }
  if (deltaWr <= -0.025) {
    return { verdict: 'TRAP', label: '慎选陷阱' }
  }
  return { verdict: 'B', label: 'B 过渡备选' }
}

const heroGuideCache = new WeakMap<SeedBundle, Map<string, HeroDetailGuide | null>>()

function resolveStageBias(
  name: string,
  desc: string | undefined,
  stageStats: Partial<Record<'1' | '2' | '3' | '4', { games: number; winRate: number }>>
): 'early' | 'late' | 'neutral' {
  const s1 = stageStats['1']
  const s4 = stageStats['4']
  if (s1 && s4 && s1.games >= 30 && s4.games >= 30) {
    const diff = s1.winRate - s4.winRate
    if (diff >= 0.025) return 'early'
    if (diff <= -0.025) return 'late'
  }
  return classifyStageBias(name, desc ?? '')
}

export function buildHeroDetailGuide(bundle: SeedBundle, heroId: string): HeroDetailGuide | null {
  let byHero = heroGuideCache.get(bundle)
  if (!byHero) {
    byHero = new Map<string, HeroDetailGuide | null>()
    heroGuideCache.set(bundle, byHero)
  }
  if (byHero.has(heroId)) {
    return byHero.get(heroId) ?? null
  }

  const hero = bundle.heroes[heroId]
  if (!hero) {
    byHero.set(heroId, null)
    return null
  }

  const rawRows = bundle.heroAugments[heroId] || []
  const excluded = new Set(bundle.excludedAugmentIds ?? [])
  const boundMap = bundle.heroAugmentItems[heroId] || {}
  const heroStageMap = bundle.heroAugmentStages?.[heroId]
  const globalStageLifts = getGlobalStageLifts(bundle)

  const tempStats = rawRows
    .map(([augId, games, wins, lowSampleNum]) => {
      const augMeta = bundle.augments[augId]
      if (!augMeta || excluded.has(augId) || !hasValidCounts(games, wins)) return null
      const provisional = bundle.provisionalAugments?.[augId]
      const prior = provisional
        ? smoothWinRate(provisional.wins, provisional.games, hero.smoothedWinRate)
        : hero.smoothedWinRate
      const swr = cnRate(
        bundle,
        `augment:${heroId}:${augId}`,
        smoothWinRate(wins, games, prior, BAYES_K)
      )
      const delta = swr - hero.smoothedWinRate
      const boundRaw = boundMap[augId] || []
      const boundItems = boundRaw.map(([itemId, name, bGames, bWins, evidence]) => ({
        ...evidence,
        itemId,
        name: name || bundle.items[itemId]?.name || itemId,
        games: bGames,
        winRate: Number(
          cnRate(
            bundle,
            `augment-item:${heroId}:${augId}:${itemId}`,
            bWins / Math.max(1, bGames)
          ).toFixed(4)
        )
      }))
      const stageStats: Partial<Record<'1' | '2' | '3' | '4', StageAugmentStat>> = {}
      const augGlobalLifts = globalStageLifts.get(augId)
      for (const stage of ['1', '2', '3', '4'] as const) {
        const hit = heroStageMap?.[stage]?.find((row) => row[0] === augId)
        if (hit && hasValidCounts(hit[1], hit[2]) && hit[1] >= 15) {
          const stageWr = cnRate(
            bundle,
            `stage:${heroId}:${stage}:${augId}`,
            smoothWinRate(hit[2], hit[1], swr, 120)
          )
          stageStats[stage] = {
            games: hit[1],
            winRate: Number(stageWr.toFixed(4)),
            deltaWinRate: Number((stageWr - hero.smoothedWinRate).toFixed(4)),
            empirical: true
          }
        } else if (augGlobalLifts?.[stage]) {
          const adjustedWr = Math.max(0.15, Math.min(0.85, swr + augGlobalLifts[stage].lift))
          stageStats[stage] = {
            games: augGlobalLifts[stage].games,
            winRate: Number(adjustedWr.toFixed(4)),
            deltaWinRate: Number((adjustedWr - hero.smoothedWinRate).toFixed(4)),
            empirical: true
          }
        }
      }
      const stageBias = resolveStageBias(augMeta.name, augMeta.desc, stageStats)
      return {
        augmentId: augId,
        games,
        wins,
        rawWinRate: Number((wins / Math.max(1, games)).toFixed(4)),
        smoothedWinRate: Number(swr.toFixed(4)),
        deltaWinRate: Number(delta.toFixed(4)),
        pickShare: Number((games / Math.max(1, hero.games)).toFixed(4)),
        lowSample: Boolean(lowSampleNum) || games < MIN_AUGMENT_SAMPLE,
        boundItems: boundItems.length > 0 ? boundItems : undefined,
        stageStats: Object.keys(stageStats).length > 0 ? stageStats : undefined,
        stageBias
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)

  const augments: HeroAugmentStat[] = tempStats.map((st, idx) => {
    const { verdict, label } = classifyAugmentVerdict(st.deltaWinRate, st.games, idx, st.lowSample)
    return {
      ...st,
      verdict,
      verdictLabel: label
    }
  })

  const trapAugments = [...augments]
    .filter((a) => a.verdict === 'TRAP' || (a.deltaWinRate <= -0.025 && a.games >= 180))
    .sort((a, b) => a.deltaWinRate - b.deltaWinRate)
    .slice(0, 6)

  const archetypes = deriveHeroArchetypes(hero, augments, bundle)

  const augmentPivotBuilds: AugmentPivotBuild[] = Object.entries(boundMap)
    .map(([augId, rows]) => ({
      augmentId: augId,
      items: rows.map(([itemId, name, bGames, bWins, evidence]) => ({
        ...evidence,
        itemId,
        name: name || bundle.items[itemId]?.name || itemId,
        games: bGames,
        winRate: Number(
          cnRate(
            bundle,
            `augment-item:${heroId}:${augId}:${itemId}`,
            bWins / Math.max(1, bGames)
          ).toFixed(4)
        )
      }))
    }))
    .filter((p) => p.items.length > 0 && bundle.augments[p.augmentId])
    .sort((a, b) => (b.items[0]?.games || 0) - (a.items[0]?.games || 0))
    .slice(0, 6)

  const spellRows = bundle.heroSpells[heroId] || []
  const bestSpells = spellRows.map(([combo, games, wins]) => {
    const ids = combo
      .split(/[+_]/)
      .map((id) => id.trim())
      .filter(Boolean)
    const normalizedKey =
      ids.length === 2 && ids.every((part) => /^[1-9]\d{0,6}$/.test(part))
        ? [...ids].sort((a, b) => Number(a) - Number(b)).join('+')
        : combo
    const label = ids.map((id) => SPELL_NAMES[id] || `技能${id}`).join(' + ')
    const calibratedWr = cnRate(
      bundle,
      `spell:${heroId}:${normalizedKey}`,
      wins / Math.max(1, games)
    )
    return {
      spellIds: ids,
      label,
      games,
      winRate: Number(calibratedWr.toFixed(4))
    }
  })

  const coreBuilds = bundle.coreBuilds[heroId] || []
  const referenceBootIds = [
    ...new Set((bundle.heroBuildPaths?.[heroId] ?? []).flatMap((buildPath) => buildPath.boots))
  ].filter(
    (itemId) =>
      itemId !== '1001' &&
      bundle.items[itemId]?.types.includes('Boots') === true &&
      bundle.items[itemId].totalGold >= 900
  )
  const coreItemSet = new Set(coreBuilds[0]?.items || [])
  const allItems = (bundle.heroItems[heroId] || [])
    .filter(([itemId]) => Boolean(bundle.items[itemId]))
    .map(([itemId, games, wins]) => {
      const wr = cnRate(
        bundle,
        `item:${heroId}:${itemId}`,
        smoothWinRate(wins, games, hero.smoothedWinRate, 200)
      )
      return {
        itemId,
        games,
        winRate: Number(wr.toFixed(4)),
        deltaWinRate: Number((wr - hero.smoothedWinRate).toFixed(4))
      }
    })
    .sort((a, b) => b.winRate - a.winRate)
  const situationalItems = allItems.filter((it) => !coreItemSet.has(it.itemId)).slice(0, 8)
  const heroAugIdSet = new Set(augments.map((a) => a.augmentId))
  const augmentRuleItems: Record<string, string[]> = {}
  for (const [augId, effect] of Object.entries(bundle.augmentEffects ?? {})) {
    if (!heroAugIdSet.has(augId)) continue
    const linked = [
      ...(effect.requiredItems ?? []),
      ...(effect.anyOfItems ?? []),
      ...(effect.combinesInto ? [effect.combinesInto] : [])
    ].filter((id) => Boolean(bundle.items[id]))
    if (linked.length > 0) {
      augmentRuleItems[augId] = [...new Set(linked)]
    }
  }
  const skillBalance = bundle.heroSkillBalance?.[heroId]

  const rawSkillOrders = bundle.heroSkillOrders?.[heroId] ?? []
  const totalSkillSamples = rawSkillOrders.reduce((sum, row) => sum + row[1], 0)
  const skillOrders =
    totalSkillSamples > 0
      ? rawSkillOrders.slice(0, 3).map(([order, games, wins]) => ({
          order: order.split('').join(' > '),
          games,
          winRate: Number((wins / Math.max(1, games)).toFixed(4)),
          pickShare: Number((games / totalSkillSamples).toFixed(4))
        }))
      : undefined

  // Build hero augment combos: CN observed pairs + HexBuddy curated golden mechanic pairs
  const augmentCombos: HeroAugmentComboCard[] = []
  const seenComboKeys = new Set<string>()
  for (const row of [...(bundle.heroAugmentCombos?.[heroId] ?? [])]
    .filter((r) => r.games >= 20 && r.augmentIds.length === 2)
    .sort((a, b) => b.wins / Math.max(1, b.games) - a.wins / Math.max(1, a.games))) {
    const [aId, bId] = row.augmentIds
    if (!bundle.augments[aId] || !bundle.augments[bId]) continue
    const key = [aId, bId].sort().join('_')
    if (seenComboKeys.has(key)) continue
    seenComboKeys.add(key)
    const wr = cnRate(
      bundle,
      `pair:${heroId}:${key}`,
      smoothWinRate(row.wins, row.games, hero.smoothedWinRate, 120)
    )
    const goldenHit = findGoldenPartnersForAugment(bundle.augments[aId], {
      [bId]: bundle.augments[bId]
    })[0]
    augmentCombos.push({
      augmentIds: [aId, bId],
      comboName: goldenHit?.comboName,
      desc: goldenHit?.desc,
      games: row.games,
      winRate: Number(wr.toFixed(4)),
      deltaWinRate: Number((wr - hero.smoothedWinRate).toFixed(4)),
      source: 'cn-observed'
    })
    if (augmentCombos.length >= 6) break
  }

  const topCandidateAugs = augments
    .filter((a) => a.verdict !== 'TRAP' && a.deltaWinRate >= -0.005)
    .slice(0, 28)
  const topAugMap = Object.fromEntries(
    topCandidateAugs
      .map((a) => bundle.augments[a.augmentId])
      .filter((m): m is NonNullable<typeof m> => Boolean(m))
      .map((m) => [m.id, m])
  )
  for (const stat of topCandidateAugs) {
    if (augmentCombos.length >= 10) break
    const meta = topAugMap[stat.augmentId]
    if (!meta) continue
    for (const partner of findGoldenPartnersForAugment(meta, topAugMap)) {
      const key = [meta.id, partner.augmentId].sort().join('_')
      if (seenComboKeys.has(key)) continue
      seenComboKeys.add(key)
      augmentCombos.push({
        augmentIds: [meta.id, partner.augmentId],
        comboName: partner.comboName,
        desc: partner.desc,
        source: 'golden-rule'
      })
      if (augmentCombos.length >= 10) break
    }
  }

  const result: HeroDetailGuide = {
    hero,
    bestSpells,
    augments,
    trapAugments,
    coreBuilds,
    augmentPivotBuilds,
    situationalItems,
    allItems,
    archetypes,
    referenceBootIds: referenceBootIds.length ? referenceBootIds : undefined,
    skillBalance: skillBalance?.length ? skillBalance : undefined,
    skillOrders,
    augmentCombos: augmentCombos.length > 0 ? augmentCombos : undefined,
    augmentRuleItems: Object.keys(augmentRuleItems).length > 0 ? augmentRuleItems : undefined
  }
  byHero.set(heroId, result)
  return result
}

export function buildAugmentReverseDetail(
  bundle: SeedBundle,
  augmentId: string
): AugmentReverseDetail | null {
  const augment = bundle.augments[augmentId]
  if (!augment) return null

  let totalGames = 0
  let totalWins = 0
  const fits: AugmentHeroFit[] = []

  for (const [heroId, rows] of Object.entries(bundle.heroAugments)) {
    const hero = bundle.heroes[heroId]
    if (!hero) continue
    const hit = rows.find((r) => r[0] === augmentId)
    if (!hit) continue
    const [, games, wins] = hit
    if (!hasValidCounts(games, wins)) continue
    totalGames += games
    totalWins += wins
    if (games < 80) continue

    const swr = cnRate(
      bundle,
      `augment:${heroId}:${augmentId}`,
      smoothWinRate(wins, games, hero.smoothedWinRate, BAYES_K)
    )
    const delta = swr - hero.smoothedWinRate
    const { verdict } = classifyAugmentVerdict(delta, games, 5, Boolean(hit[3]))
    fits.push({
      heroId,
      games,
      smoothedWinRate: Number(swr.toFixed(4)),
      deltaWinRate: Number(delta.toFixed(4)),
      verdict
    })
  }

  const bestHeroes = [...fits]
    .sort(
      (a, b) =>
        b.deltaWinRate * 0.65 +
        b.smoothedWinRate * 0.35 -
        (a.deltaWinRate * 0.65 + a.smoothedWinRate * 0.35)
    )
    .slice(0, 10)

  const trapHeroes = [...fits]
    .filter((f) => f.deltaWinRate <= -0.02 && f.games >= 150)
    .sort((a, b) => a.deltaWinRate - b.deltaWinRate)
    .slice(0, 6)

  // Cross-hero empirical stage stats (1..4) when CN overlay has >= 30 games per stage
  const stageAcc: Record<'1' | '2' | '3' | '4', [number, number]> = {
    '1': [0, 0],
    '2': [0, 0],
    '3': [0, 0],
    '4': [0, 0]
  }
  for (const heroStages of Object.values(bundle.heroAugmentStages ?? {})) {
    for (const stage of ['1', '2', '3', '4'] as const) {
      const hit = heroStages?.[stage]?.find((row) => row[0] === augmentId)
      if (hit && hasValidCounts(hit[1], hit[2])) {
        stageAcc[stage][0] += hit[1]
        stageAcc[stage][1] += hit[2]
      }
    }
  }
  const stageStats: Partial<Record<'1' | '2' | '3' | '4', { games: number; winRate: number }>> = {}
  for (const stage of ['1', '2', '3', '4'] as const) {
    const [g, w] = stageAcc[stage]
    if (g >= 30) {
      stageStats[stage] = { games: g, winRate: Number((w / g).toFixed(4)) }
    }
  }
  const stageBias = resolveStageBias(augment.name, augment.desc, stageStats)

  // Aggregate cross-hero CN observed partner stats for this augment
  const observedPartners = new Map<string, [number, number]>()
  for (const rows of Object.values(bundle.heroAugmentCombos ?? {})) {
    for (const row of rows) {
      if (row.augmentIds.length !== 2 || !row.augmentIds.includes(augmentId)) continue
      const partnerId = row.augmentIds[0] === augmentId ? row.augmentIds[1] : row.augmentIds[0]
      if (!bundle.augments[partnerId]) continue
      const prev = observedPartners.get(partnerId) ?? [0, 0]
      prev[0] += row.games
      prev[1] += row.wins
      observedPartners.set(partnerId, prev)
    }
  }
  const partnerMap = new Map<string, AugmentPartnerDetail>()
  for (const golden of findGoldenPartnersForAugment(augment, bundle.augments).slice(0, 8)) {
    const obs = observedPartners.get(golden.augmentId)
    partnerMap.set(golden.augmentId, {
      augmentId: golden.augmentId,
      comboName: golden.comboName,
      desc: golden.desc,
      ...(obs && obs[0] >= 20
        ? { observedGames: obs[0], observedWinRate: Number((obs[1] / obs[0]).toFixed(4)) }
        : {})
    })
  }
  for (const [partnerId, [g, w]] of [...observedPartners.entries()]
    .filter(([, [g]]) => g >= 30)
    .sort((a, b) => b[1][1] / b[1][0] - a[1][1] / a[1][0])) {
    if (partnerMap.size >= 8) break
    if (partnerMap.has(partnerId)) continue
    partnerMap.set(partnerId, {
      augmentId: partnerId,
      comboName: '国服高胜率搭档',
      desc: `全英雄同局组合实测 ${g} 场`,
      observedGames: g,
      observedWinRate: Number((w / g).toFixed(4))
    })
  }

  // Linked equipment from HexBuddy augmentEffects + top empirical heroAugmentItems
  const linkedItemCounts = new Map<string, number>()
  const eff = bundle.augmentEffects?.[augmentId]
  for (const iid of [
    ...(eff?.requiredItems ?? []),
    ...(eff?.anyOfItems ?? []),
    ...(eff?.combinesInto ? [eff.combinesInto] : [])
  ]) {
    if (bundle.items[iid]) linkedItemCounts.set(iid, 1_000_000)
  }
  for (const byAug of Object.values(bundle.heroAugmentItems ?? {})) {
    for (const row of byAug[augmentId] ?? []) {
      if (!bundle.items[row[0]]) continue
      linkedItemCounts.set(row[0], (linkedItemCounts.get(row[0]) ?? 0) + row[2])
    }
  }
  const linkedItemIds = [...linkedItemCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id]) => id)

  return {
    augment,
    avgWinRate: totalGames > 0 ? Number((totalWins / totalGames).toFixed(4)) : null,
    totalPickGames: totalGames,
    bestHeroes,
    trapHeroes,
    stageStats: Object.keys(stageStats).length > 0 ? stageStats : undefined,
    stageBias,
    partnerAugments: partnerMap.size > 0 ? [...partnerMap.values()] : undefined,
    linkedItemIds: linkedItemIds.length > 0 ? linkedItemIds : undefined
  }
}
