import type { AugmentMeta } from '@shared/types'

export const CROSS_TAG_SYNERGY: Record<string, string[]> = {
  crit: ['haste', 'onhit'],
  burn: ['haste', 'tank'],
  haste: ['burn', 'crit', 'heal', 'shield'],
  tank: ['heal', 'shield', 'burn'],
  heal: ['tank', 'shield', 'haste'],
  shield: ['tank', 'heal', 'haste'],
  onhit: ['crit', 'mobility'],
  mobility: ['onhit', 'crit']
}

export type ScoreBucket = 'combo' | 'route' | 'team' | 'timing' | 'conflict'
export interface ScoreFactor {
  bucket: ScoreBucket
  deltaPoints: number
  tag?: string
  reason: string
  priority: number
}

export function classifyCardTraits(meta: AugmentMeta, tags = meta.tags) {
  const text = `${meta.name} ${meta.desc}`
  return {
    text,
    isExplosiveYolo:
      tags.includes('crit') ||
      tags.includes('onhit') ||
      /玻璃大炮|珠光|巨人杀手|双刀|瞄准镜|科学狂人|利刃华尔兹|核弹|毁灭|暴击/.test(text),
    isFragilePenalty: /玻璃大炮/.test(meta.name),
    isTankBuster:
      tags.includes('burn') ||
      tags.includes('onhit') ||
      /巨人杀手|侵蚀|腐蚀|真实伤害|炼狱导管|最大生命值(?:的)?(?:额外)?(?:魔法|物理|真实)?伤害|百分比(?:最大)?生命/.test(
        text
      ),
    isAntiDive:
      tags.includes('shield') ||
      tags.includes('heal') ||
      /无敌|金身|护盾|韧性|定身|歌利亚|泰坦|复活|减伤/.test(text),
    isSustainAntiPoke:
      tags.includes('heal') ||
      tags.includes('shield') ||
      tags.includes('mobility') ||
      /回复|吸血|治疗|护盾|雪球|突进|海洋/.test(text),
    isTormentCard:
      tags.includes('burn') ||
      tags.includes('haste') ||
      tags.includes('tank') ||
      tags.includes('heal') ||
      /冰霜|冰川|减速|灼烧|循环|折磨|心之钢|歌利亚|不灭|海洋/.test(text),
    isScalingQuest: /任务|层数|永久|无限叠加|心之钢|金币|发育|每击杀|每参与/.test(text),
    isTankCard: tags.includes('tank') || /最大生命|护甲|魔抗|体型|歌利亚|心之钢/.test(text),
    isApFriendly:
      tags.includes('burn') || tags.includes('haste') || /法术强度|技能暴击|珠光/.test(text),
    isAdFriendly:
      tags.includes('onhit') || tags.includes('crit') || /攻击速度|攻击力|射程|普攻/.test(text)
  }
}
