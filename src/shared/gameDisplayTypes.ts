export interface LeagueDisplayMode {
  configPath: string | null
  windowMode: 0 | 1 | 2 | null
  isExclusiveFullscreen: boolean
}
export interface LeagueBorderlessResult { ok: boolean; message: string; backupPath?: string }
