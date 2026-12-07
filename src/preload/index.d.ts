import type { HexBuddyApi } from './index'
import type { ShareImageApi } from '@shared/shareTypes'

declare global {
  interface Window {
    hexbuddy: HexBuddyApi & ShareImageApi
  }
}
