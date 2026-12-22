import { matchHash } from '../src/validator.ts'
import type { Match } from '../src/types.ts'
export const clientId = '12345678-1234-4234-8234-123456789abc'
export function fixture(index = 0, patch = '16.23'): Match {
  const match: Match = {
    schemaVersion: 1,
    matchHash: '',
    patch,
    queueId: 2400,
    gameMode: 'KIWI',
    mapId: 12,
    gameDurationSec: 1300 + index,
    gameCreationBucket: 5_987_333,
    participants: Array.from({ length: 10 }, (_, i) => ({
      teamId: i < 5 ? 100 : 200,
      championId: String(i === 0 ? 22 : i + 30),
      win: i < 5,
      spells: ['4', '32'],
      items: ['3031', '3006', '3085', '3072', '1036'],
      augments: ['1048', '1205', '3134', '2157']
    }))
  }
  match.matchHash = matchHash(match)
  return match
}
