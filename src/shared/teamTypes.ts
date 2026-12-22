export interface LiveTeamPlayer {
  heroId: string
  kills: number
  deaths: number
  assists: number
  level?: number
  itemIds: string[]
}
export interface EnemyPlayerLiveInfo extends LiveTeamPlayer {
  isFedBoss: boolean
}
export interface AllyPlayerLiveInfo extends LiveTeamPlayer {
  isFedCarry: boolean
}
export interface ResistanceFocus {
  armor: boolean
  mr: boolean
}
