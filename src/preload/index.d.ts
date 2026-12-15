import type { HexBuddyApi } from './index'
export type { ItemRecipe } from '../shared/seedExtensions'

declare global {
  interface Window {
    hexbuddy: HexBuddyApi
  }
}
