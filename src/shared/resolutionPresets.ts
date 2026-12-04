export interface ResolutionPreset {
  id: string
  label: string
  shortLabel: string
  width: number
  height: number
  aspectTag: string
  recommendedFor: 'both' | 'client' | 'game'
}

export const SIMULATOR_RESOLUTION_PRESETS: ResolutionPreset[] = [
  {
    id: '1280x720',
    label: '1280×720 · 客户端标准小窗 / 720P',
    shortLabel: '1280×720 (小窗)',
    width: 1280,
    height: 720,
    aspectTag: '16:9',
    recommendedFor: 'both'
  },
  {
    id: '1600x900',
    label: '1600×900 · 客户端大窗 / 常见窗口化',
    shortLabel: '1600×900 (窗口)',
    width: 1600,
    height: 900,
    aspectTag: '16:9',
    recommendedFor: 'both'
  },
  {
    id: '1920x1080',
    label: '1920×1080 · 主流 1080P 全高清',
    shortLabel: '1920×1080 (16:9)',
    width: 1920,
    height: 1080,
    aspectTag: '16:9',
    recommendedFor: 'both'
  },
  {
    id: '2560x1440',
    label: '2560×1440 · 主流 2K 电竞屏',
    shortLabel: '2560×1440 (2K)',
    width: 2560,
    height: 1440,
    aspectTag: '16:9',
    recommendedFor: 'game'
  },
  {
    id: '2560x1600',
    label: '2560×1600 · 游戏本全屏 16:10',
    shortLabel: '2560×1600 (16:10)',
    width: 2560,
    height: 1600,
    aspectTag: '16:10',
    recommendedFor: 'game'
  },
  {
    id: '3440x1440',
    label: '3440×1440 · 超宽带鱼屏 21:9',
    shortLabel: '3440×1440 (21:9)',
    width: 3440,
    height: 1440,
    aspectTag: '21:9',
    recommendedFor: 'game'
  }
]
