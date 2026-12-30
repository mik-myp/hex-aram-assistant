import type { SeedBundle } from '@shared/types'
import type { PlayerCombatProfile } from './teamCompAnalyzer'

/**
 * Champions with reliable hard CC reduced by Tenacity (stuns, roots, fears, taunts, charms, sleep).
 * Excludes champions whose primary CC is purely knockup/knockback or suppression.
 */
export const REDUCIBLE_HARD_CC_HERO_IDS = new Set([
  '1', // Annie
  '3', // Galio
  '4', // TwistedFate
  '7', // LeBlanc
  '9', // Fiddlesticks
  '13', // Ryze
  '16', // Soraka
  '19', // Warwick (fear)
  '20', // Nunu
  '22', // Ashe
  '24', // Jax
  '25', // Morgana
  '26', // Zilean
  '32', // Amumu
  '33', // Rammus
  '34', // Anivia
  '35', // Shaco
  '37', // Sona
  '39', // Irelia
  '43', // Karma
  '44', // Taric
  '45', // Veigar
  '50', // Swain
  '57', // Maokai
  '58', // Renekton
  '60', // Elise
  '63', // Brand
  '74', // Heimerdinger
  '77', // Udyr
  '80', // Pantheon
  '85', // Kennen
  '89', // Leona
  '92', // Riven
  '98', // Shen
  '99', // Lux
  '101', // Xerath
  '103', // Ahri
  '106', // Volibear
  '111', // Nautilus
  '113', // Sejuani
  '117', // Lulu
  '127', // Lissandra
  '134', // Syndra
  '142', // Zoe
  '143', // Zyra
  '147', // Seraphine
  '164', // Camille
  '201', // Braum
  '233', // Briar
  '234', // Viego
  '245', // Ekko
  '246', // Qiyana
  '412', // Thresh
  '427', // Ivern
  '497', // Rakan
  '518', // Neeko
  '526', // Rell
  '555', // Pyke
  '711', // Vex
  '876', // Lillia
  '910' // Hwei
])

/**
 * Champions with true Suppression ultimates (Tenacity = 0%, cleansable via Quicksilver Sash / Mercurial Scimitar).
 * Mordekaiser R is intentionally excluded (no longer QSS-cleansable since Patch 14.8).
 */
export const SUPPRESSION_HERO_IDS = new Set([
  '90', // Malzahar
  '19', // Warwick
  '72' // Skarner
])

/**
 * Champions whose signature teamfight disruption is knockup/knockback (unreducible by Tenacity).
 */
export const DISPLACEMENT_HEAVY_HERO_IDS = new Set([
  '5', // XinZhao
  '12', // Alistar
  '18', // Tristana
  '31', // ChoGath
  '40', // Janna
  '53', // Blitzcrank
  '54', // Malphite
  '61', // Orianna
  '62', // MonkeyKing
  '64', // LeeSin
  '78', // Poppy
  '79', // Gragas
  '154', // Zac
  '157', // Yasuo
  '268', // Azir
  '421', // RekSai
  '897' // KSante
])

export interface EnemyControlThreatProfile {
  reducibleHardCcCount: number
  reducibleHardCcNames: string[]
  suppressionHeroIds: string[]
  suppressionHeroNames: string[]
  displacementCount: number
  displacementNames: string[]
  /** True when enemy CC is mostly knockups/knockbacks where Tenacity (Mercury's Treads) underperforms. */
  displacementHeavy: boolean
  summaryNote?: string
}

export function analyzeEnemyControlThreats(
  bundle: SeedBundle,
  enemies: readonly PlayerCombatProfile[]
): EnemyControlThreatProfile {
  const reducibleHardCcNames: string[] = []
  const suppressionHeroIds: string[] = []
  const suppressionHeroNames: string[] = []
  const displacementNames: string[] = []

  for (const enemy of enemies) {
    const heroName = bundle.heroes[enemy.heroId]?.name ?? enemy.name
    if (SUPPRESSION_HERO_IDS.has(enemy.heroId)) {
      suppressionHeroIds.push(enemy.heroId)
      suppressionHeroNames.push(heroName)
    }
    if (REDUCIBLE_HARD_CC_HERO_IDS.has(enemy.heroId)) {
      reducibleHardCcNames.push(heroName)
    }
    if (DISPLACEMENT_HEAVY_HERO_IDS.has(enemy.heroId)) {
      displacementNames.push(heroName)
    }
  }

  const reducibleHardCcCount = reducibleHardCcNames.length
  const displacementCount = displacementNames.length
  const displacementHeavy = displacementCount >= 2 && reducibleHardCcCount <= 1

  let summaryNote: string | undefined
  if (suppressionHeroNames.length > 0) {
    summaryNote = `敌方【${suppressionHeroNames.slice(0, 2).join('/')}】含压制大招（韧性无效），C位留意水银饰带`
  } else if (reducibleHardCcCount >= 3) {
    summaryNote = `敌方 ${reducibleHardCcNames.slice(0, 3).join('/')} 硬控密集，水银鞋韧性收益高`
  } else if (displacementHeavy) {
    summaryNote = `敌方以 ${displacementNames.slice(0, 3).join('/')} 击飞/击退为主（韧性不减免），慎为韧性硬出水银鞋`
  }

  return {
    reducibleHardCcCount,
    reducibleHardCcNames,
    suppressionHeroIds,
    suppressionHeroNames,
    displacementCount,
    displacementNames,
    displacementHeavy,
    summaryNote
  }
}
