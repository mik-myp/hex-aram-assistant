import { describe, expect, it } from 'vitest'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { sanitizeUserPreferences, buildConfigBackupJson, parseConfigBackupJson, DEFAULT_APP_SETTINGS } from '../src/shared/configSchema'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import type { AugmentPreferenceMode } from '../src/shared/types'
import { scoringBaseline } from '../src/main/ai/scoringBaseline'
import { buildHeroDetailGuide } from '../src/main/data/synergyEngine'
import { smoothWinRate } from '../src/shared/statistics'

const prefs = (augmentPreferenceMode: AugmentPreferenceMode) => ({ augmentPreferenceMode })
describe('v1.0.1 augment preference and honest ranking', () => {
  it('cleans modes and preserves them through backups while migrating old configurations', () => {
    for (const mode of ['balanced', 'fun', 'winrate'] as const) {
      const clean = sanitizeUserPreferences({ augmentPreferenceMode: mode })
      expect(clean.augmentPreferenceMode).toBe(mode)
      expect(parseConfigBackupJson(buildConfigBackupJson(clean, DEFAULT_APP_SETTINGS)).prefs.augmentPreferenceMode).toBe(mode)
    }
    for (const raw of [{}, null, { augmentPreferenceMode: 'FUN' }, { augmentPreferenceMode: ['fun'] }]) {
      expect(sanitizeUserPreferences(raw).augmentPreferenceMode).toBe('balanced')
    }
  })
  it.each(['balanced', 'winrate'] as const)('does not let route or shared tags hijack %s ranking', mode => {
    const bundle = readSeedBundle()
    bundle.heroAugmentStages = {}; bundle.heroAugmentCombos = {}
    bundle.heroAugments['12'] = [['1030', 10000, 4500, 0], ['1048', 10000, 5400, 0]]
    const state = makeGameState({ myHeroId: '12', currentItemIds: ['3089'],
      selectedArchetypeId: '12-route-ap', candidateAugmentIds: ['1030', '1048'] })
    const result = computeLocalTacticalAdvice(bundle, state, '12', prefs(mode))
    expect(result.situationalCandidates.find(row => row.isRecommendedPick)?.augmentId).toBe('1048')
    expect(result.situationalCandidates[0].adjustmentBuckets?.route).toBe(0)
  })
  it.each([200, 500, 999])('allows a reliable %i-game card to become first choice', games => {
    const bundle = readSeedBundle(); bundle.heroAugmentStages = {}
    bundle.heroAugments['12'] = [['1048', games, Math.round(games * 0.85), 0], ['1030', 10000, 4000, 0]]
    const result = computeLocalTacticalAdvice(bundle, makeGameState({ myHeroId: '12', candidateAugmentIds: ['1048', '1030'] }), '12')
    expect(result.situationalCandidates[0]).toMatchObject({ isRecommendedPick: true, referenceOnly: false })
    if (games >= 500) expect(result.situationalCandidates[0].lowSampleRelative).toBe(false)
  })
  it('keeps <200-game cards reference-only', () => {
    const bundle = readSeedBundle(); bundle.heroAugmentStages = {}
    bundle.heroAugments['12'] = [['1048', 199, 199, 0], ['1030', 500, 200, 0]]
    const result = computeLocalTacticalAdvice(bundle, makeGameState({ myHeroId: '12', candidateAugmentIds: ['1048', '1030'] }), '12')
    expect(result.situationalCandidates[0]).toMatchObject({ isRecommendedPick: false, referenceOnly: true })
  })
  it('promotes a golden combo in fun mode without changing baseline or rerolling it', () => {
    const bundle = readSeedBundle(); bundle.heroAugmentStages = {}; bundle.heroAugmentCombos = {}
    const byName = (name: string) => Object.values(bundle.augments).find(row => row.name === name)!.id
    const combo = byName('珠光护手'), partner = byName('关键暴击'), plain = '1048'
    bundle.heroAugments['12'] = [[combo, 10000, 5000, 0], [plain, 10000, 5200, 0]]
    const state = makeGameState({ myHeroId: '12', pickedAugmentIds: [partner], candidateAugmentIds: [combo, plain] })
    const winrate = computeLocalTacticalAdvice(bundle, state, '12', prefs('winrate'))
    const fun = computeLocalTacticalAdvice(bundle, state, '12', prefs('fun'))
    expect(winrate.situationalCandidates[0].baselineScore).toBe(fun.situationalCandidates[0].baselineScore)
    expect(winrate.situationalCandidates.find(row => row.isRecommendedPick)?.augmentId).toBe(plain)
    expect(fun.situationalCandidates.find(row => row.isRecommendedPick)?.augmentId).toBe(combo)
    expect(fun.situationalCandidates[0]).toMatchObject({ funSignal: { level: 'high' }, rerollAction: 'keep' })
    expect(winrate.situationalCandidates[0].rerollAction).not.toBe('reroll')
  })
  it('manual routes update previews and items while preserving all augment scores and first choice', () => {
    const bundle = readSeedBundle()
    const state = makeGameState({ myHeroId: '12', candidateAugmentIds: ['1030', '1048', '1205'] })
    const run = (route: string) => computeLocalTacticalAdvice(bundle, { ...state, selectedArchetypeId: route }, '12')
    const ap = run('12-route-ap'), tank = run('12-route-tank')
    expect(ap.route.style).toBe('AP'); expect(tank.route.style).toBe('TANK')
    expect(ap.dynamicBuildPlan.map(row => row.itemId)).not.toEqual(tank.dynamicBuildPlan.map(row => row.itemId))
    expect(ap.situationalCandidates.map(row => [row.augmentId, row.rankingScore, row.isRecommendedPick]))
      .toEqual(tank.situationalCandidates.map(row => [row.augmentId, row.rankingScore, row.isRecommendedPick]))
  })
  it.each(['物理转魔法', '歌利亚巨人'])('raises %s in fun mode while preserving measured baselines and reroll protection', name => {
    const b = readSeedBundle(), core = Object.values(b.augments).find(row => row.name === name)!
    const plain = { ...core, id: '900001', name: '普通参考', desc: '常规收益', tags: ['general'] }
    b.augments[plain.id] = plain; b.heroAugmentCombos = {}; b.heroAugmentStages = {}
    b.heroAugments['54'] = [[core.id, 10000, 5000, 0], [plain.id, 10000, 5150, 0]]
    const s = makeGameState({ myHeroId: '54', enemyHeroIds: ['54', '57', '122'], candidateAugmentIds: [core.id, plain.id] })
    const winrate = computeLocalTacticalAdvice(b, s, '54', prefs('winrate'))
    const fun = computeLocalTacticalAdvice(b, s, '54', prefs('fun'))
    expect(winrate.situationalCandidates.find(row => row.isRecommendedPick)?.augmentId).toBe(plain.id)
    expect(fun.situationalCandidates.find(row => row.isRecommendedPick)?.augmentId).toBe(core.id)
    expect(fun.situationalCandidates[0].baselineScore).toBe(winrate.situationalCandidates[0].baselineScore)
    expect(fun.situationalCandidates[0]).toMatchObject({ funSignal: { level: 'high' }, rerollAction: 'keep' })
    expect(winrate.situationalCandidates[0].rerollAction).not.toBe('reroll')
  })
  it('blends 30+ stage samples with denominator 300 and distinguishes round one from round four', () => {
    const b = readSeedBundle(), guide = buildHeroDetailGuide(b, '22')!, id = '1048'
    const stat = guide.augments.find(row => row.augmentId === id)!, all = stat.smoothedWinRate
    b.heroAugmentStages = { '22': { '1': [[id, 300, 240]], '4': [[id, 300, 90]] } }
    for (const [level, wins] of [[3, 240], [15, 90]]) {
      const result = scoringBaseline(b, makeGameState({ currentLevel: level }), '22', id, guide, stat)
      expect(result.hasStage).toBe(true)
      expect(result.baseline).toBeCloseTo((all * .5 + smoothWinRate(wins, 300, all) * .5) * 100)
    }
    b.heroAugmentStages['22']['1'] = [[id, 29, 29]]
    expect(scoringBaseline(b, makeGameState(), '22', id, guide, stat)).toMatchObject({ hasStage: false, baseline: all * 100 })
    b.heroAugmentStages['22']['1'] = [[id, 30, 30]]
    expect(scoringBaseline(b, makeGameState(), '22', id, guide, stat).hasStage).toBe(true)
  })
  it('retires slow growth highlights after round two and publishes additive score contributions in every mode', () => {
    const b = readSeedBundle(), growth = Object.values(b.augments).find(row => row.name === '超凡邪恶')!
    const s = makeGameState({ myHeroId: '22', candidateAugmentIds: [growth.id, '1205'], enemyHeroIds: ['54', '57', '122'] })
    expect(computeLocalTacticalAdvice(b, s, '22').situationalCandidates[0].funSignal?.level).toBe('medium')
    expect(computeLocalTacticalAdvice(b, { ...s, currentLevel: 15 }, '22').situationalCandidates[0].funSignal).toBeUndefined()
    for (const mode of ['balanced', 'winrate', 'fun'] as const) {
      for (const row of computeLocalTacticalAdvice(b, s, '22', prefs(mode)).situationalCandidates) {
        const sum = Object.values(row.adjustmentBuckets!).reduce((total, value) => total + value, 0)
        expect(sum).toBeCloseTo(row.ruleAdjustment, 2)
      }
    }
  })
  it('respects blacklist over funSignal, preserves keep for top-quartile fun cards, flags no-CC traps, upgrade items, and health-stacker text', () => {
    const b = readSeedBundle(); b.heroAugmentStages = {}; b.heroAugmentCombos = {}
    const jewel = Object.values(b.augments).find(row => row.name === '珠光护手')!
    const colossus = Object.values(b.augments).find(row => row.name === '巨像的勇气') ?? {
      ...jewel, id: '900010', name: '巨像的勇气', rarity: 'gold' as const, desc: '定身敌人获护盾', tags: ['tank', 'shield']
    }
    b.augments[colossus.id] = colossus
    const upgradeIe = Object.values(b.augments).find(row => row.name === '升级：无尽之刃') ?? {
      ...jewel, id: '900011', name: '升级：无尽之刃', rarity: 'prismatic' as const, desc: '升级无尽之刃', tags: ['crit']
    }
    b.augments[upgradeIe.id] = upgradeIe
    const buster = { ...jewel, id: '900012', name: '巨人杀手', rarity: 'gold' as const, desc: '最大生命值伤害', tags: ['onhit'] }
    b.augments[buster.id] = buster
    const peers = Object.values(b.augments).filter(a => a.rarity === jewel.rarity && a.id !== jewel.id).slice(0, 6)
    b.heroAugments['81'] = [
      [jewel.id, 10000, 6200, 0],
      [colossus.id, 10000, 5000, 0],
      [upgradeIe.id, 10000, 5100, 0],
      [buster.id, 10000, 5100, 0],
      ...peers.map((p, i) => [p.id, 10000, 4800 + i * 30, 0] as [string, number, number, number])
    ]
    // Top-quartile card with high funSignal stays 'keep' in balanced mode; blacklisted fun card still becomes 'reroll'.
    const baseState = makeGameState({ myHeroId: '81', candidateAugmentIds: [jewel.id, peers[0].id] })
    const topKeep = computeLocalTacticalAdvice(b, baseState, '81', prefs('balanced'))
    expect(topKeep.situationalCandidates[0].rerollAction).toBe('keep')
    const blacklisted = computeLocalTacticalAdvice(b, baseState, '81', { augmentPreferenceMode: 'fun', blacklistedAugmentIds: [jewel.id] })
    expect(blacklisted.situationalCandidates[0].rerollAction).toBe('reroll')
    // Zero-hard-CC Ezreal gets a soft conflict warning on 巨像的勇气.
    b.heroCombatProfiles!['81'].hasHardCc = false
    const noCc = computeLocalTacticalAdvice(b, makeGameState({ myHeroId: '81', candidateAugmentIds: [colossus.id, peers[0].id] }), '81')
    expect(noCc.situationalCandidates[0].primaryTag).toContain('缺少硬控')
    // Owned base item triggers instant upgrade signal; 5 completed items without base item notes full slots.
    const ownedUpgrade = computeLocalTacticalAdvice(b, makeGameState({ myHeroId: '81', currentItemIds: ['3031'], candidateAugmentIds: [upgradeIe.id, peers[0].id] }), '81')
    expect(ownedUpgrade.situationalCandidates[0].funSignal?.label).toContain('已有底装')
    const fullSlots = computeLocalTacticalAdvice(b, makeGameState({ myHeroId: '81', currentItemIds: ['3089', '4645', '3135', '3157', '6653'], candidateAugmentIds: [upgradeIe.id, peers[0].id] }), '81')
    expect(fullSlots.situationalCandidates[0].routeFitTag).toContain('装备栏已满')
    // Non-tank HP-stacking bruisers (0 tanks, 2 healthStackers) never print "针对敌方 0 名前排".
    b.itemConstraints!['3053'].hp = 450; b.itemConstraints!['3748'].hp = 450
    const steelEnemies = computeLocalTacticalAdvice(b, makeGameState({ myHeroId: '81', enemyHeroIds: ['122', '86'],
      enemyPlayers: [
        { heroId: '122', kills: 0, deaths: 0, assists: 0, isFedBoss: false, itemIds: ['3053', '3748'] },
        { heroId: '86', kills: 0, deaths: 0, assists: 0, isFedBoss: false, itemIds: ['3053', '3748'] }
      ], candidateAugmentIds: [buster.id, peers[0].id] }), '81')
    expect(steelEnemies.threatRadar.enemyTankCount).toBe(0)
    expect(steelEnemies.threatRadar.enemyHealthStackers).toBe(2)
    expect(steelEnemies.situationalCandidates[0].situationReasons.join(' ')).not.toContain('0 名前排')
    expect(steelEnemies.situationalCandidates[0].situationReasons.join(' ')).toContain('高血量目标')
  })
})
