import type { GameLiveState, PickedAugmentRecord, WindowBoundsRect } from '@shared/types'
import { matchIconSlotFromBuffer, type CompiledIconTemplate } from '@shared/iconMatcher'
import portraits from '../../../resources/seed-data/hero-icon-fingerprints.json'

type Rect = WindowBoundsRect
type Region = { bgra: Uint8Array; width: number; height: number; release?: () => void }
type Capture = (rect: Rect) => Region | null

/**
 * Per-slot scoreboard reading (length up to 6):
 * - string: uniquely matched augment ID
 * - null: icon detected but unreadable or disagreed across frames
 * - undefined: empty slot (no icon signal)
 */
export type BoardReading = Array<string | null | undefined>

interface PortraitRowMatch {
  side: number
  index: number
  score: number
}

const portraitCache = new Map<string, Uint8Array>()

/** Game UI coordinate system (1600x1200 virtual grid centered in client viewport). */
export function boardRect(bounds: Rect, x: number, y: number, w: number, h: number): Rect {
  const k = Math.min(bounds.width / 1600, bounds.height / 1200)
  return {
    x: Math.round(bounds.x + bounds.width / 2 + (x - 800) * k),
    y: Math.round(bounds.y + bounds.height / 2 + (y - 600) * k),
    width: Math.round(w * k),
    height: Math.round(h * k)
  }
}

function portraitSimilarity(frame: Region, box: Rect, reference: Uint8Array): number {
  let sx = 0
  let sy = 0
  let xx = 0
  let yy = 0
  let xy = 0
  let n = 0
  for (let i = 0; i < 256; i++) {
    const u = i % 16
    const v = i >> 4
    const distance = Math.hypot(u - 7.5, v - 7.5)
    if (distance > 6.9 || distance < 2.6 || (v >= 10 && (u >= 10 || u < 5))) continue
    let sum = 0
    let samples = 0
    for (
      let py = box.y + Math.floor((v * box.height) / 16);
      py < box.y + Math.floor(((v + 1) * box.height) / 16);
      py++
    ) {
      for (
        let px = box.x + Math.floor((u * box.width) / 16);
        px < box.x + Math.floor(((u + 1) * box.width) / 16);
        px++
      ) {
        if (px < 0 || py < 0 || px >= frame.width || py >= frame.height) continue
        const offset = (py * frame.width + px) * 4
        sum +=
          frame.bgra[offset] * 0.114 +
          frame.bgra[offset + 1] * 0.587 +
          frame.bgra[offset + 2] * 0.299
        samples++
      }
    }
    if (samples === 0) continue
    const x = reference[i]
    const y = sum / samples
    sx += x
    sy += y
    xx += x * x
    yy += y * y
    xy += x * y
    n++
  }
  if (n < 16) return 0
  const variance = yy - (sy * sy) / n
  const refVar = xx - (sx * sx) / n
  return variance > n * 6 && refVar > 0 ? (xy - (sx * sy) / n) / Math.sqrt(refVar * variance) : 0
}

export function findBoardRow(
  bounds: Rect,
  heroId: string,
  capture: Capture
): PortraitRowMatch | null {
  const entry = (portraits.entries as Record<string, string>)[heroId]
  if (!entry) return null
  const ref = portraitCache.get(heroId) ?? Buffer.from(entry, 'base64')
  portraitCache.set(heroId, ref)
  const rows: PortraitRowMatch[] = []
  for (const x of [279, 668, 877]) {
    const strip = boardRect(bounds, x - 6, 350, 68, 406)
    strip.width = Math.max(64, strip.width)
    const image = capture(strip)
    if (!image) continue
    try {
      for (let index = 0; index < 5; index++) {
        const base = boardRect(bounds, x, 357 + 84 * index, 55, 55)
        const box = { ...base, x: base.x - strip.x, y: base.y - strip.y }
        let score = 0
        const d = Math.max(1, Math.round(box.width / 28))
        for (const dx of [-d, 0, d]) {
          for (const dy of [-d, 0, d]) {
            score = Math.max(
              score,
              portraitSimilarity(image, { ...box, x: box.x + dx, y: box.y + dy }, ref)
            )
          }
        }
        rows.push({ side: x === 877 ? 1 : 0, index, score })
      }
    } finally {
      image.release?.()
    }
  }
  rows.sort((a, b) => b.score - a.score)
  return rows[0]?.score >= 0.66 && rows[0].score - (rows[1]?.score ?? 0) >= 0.18 ? rows[0] : null
}

export function readBoard(
  bounds: Rect,
  state: GameLiveState,
  templates: CompiledIconTemplate[],
  capture: Capture
): BoardReading | null {
  if (
    !state.myHeroId ||
    !templates.length ||
    state.allyHeroIds.filter((id) => id === state.myHeroId).length > 1 ||
    state.enemyHeroIds.includes(state.myHeroId)
  )
    return null
  const row = findBoardRow(bounds, state.myHeroId, capture)
  if (!row) return null
  const x = row.side ? 1452 : 52
  const y = 350 + row.index * 84
  const strip = boardRect(bounds, x - 5, y - 4, 108, 75)
  strip.width = Math.max(64, strip.width)
  const image = capture(strip)
  if (!image) return null
  const read: BoardReading = []
  try {
    for (let slot = 0; slot < 6; slot++) {
      const box = boardRect(bounds, x + (slot % 3) * 33, y + 3 + Math.floor(slot / 3) * 33, 30, 30)
      box.x -= strip.x
      box.y -= strip.y
      const hit = matchIconSlotFromBuffer(
        image.bgra,
        image.width,
        image.height,
        box,
        templates,
        true,
        undefined,
        { scales: [0.82, 1, 1.12], exhaustive: true }
      )
      let id = hit && hit.score >= 0.84 && hit.margin >= 0.045 ? hit.augmentId : null
      if (!id && hit?.tiedCandidateIds && hit.score >= 0.88) {
        const rounds = state.pickRounds ?? []
        const candidateMatches = rounds
          .flatMap((round) => round.candidateIds)
          .filter((candidate) => hit.tiedCandidateIds!.includes(candidate))
        const uniqueChoices = [...new Set(candidateMatches)]
        if (uniqueChoices.length === 1) id = uniqueChoices[0]
      }
      read.push(hit ? id : undefined)
    }
  } finally {
    image.release?.()
  }
  return read
}

function expectedAugmentCount(level: number): number {
  return [3, 7, 11, 15].filter((milestone) => level >= milestone).length
}

/**
 * Reconcile a consensus scoreboard reading into `GameLiveState`.
 *
 * Key guarantees:
 * - P0-03: A complete, unambiguous board reading FIRST revokes any `auto-inferred` record
 *   falsified by absence from the player's own row, and then restores verified holdings even
 *   when earlier OCR rounds had incomplete candidates.
 * - P1-03: Unreadable or iconless scoreboard frames NEVER destroy a pending `removedAugment`
 *   undo token; manual deletion stays undoable until re-picked or replaced.
 * - Manual `user-confirmed` and `simulator` records are never overwritten by scoreboard reads.
 */
export function mergeBoard(state: GameLiveState, slots: BoardReading, now: number): GameLiveState {
  const normalized: BoardReading = Array.from({ length: 6 }, (_, index) => slots[index])
  const uncertain = normalized.includes(null)
  const observedEntries = normalized
    .map((id, slot) => (typeof id === 'string' ? { slot, id } : null))
    .filter((entry): entry is { slot: number; id: string } => entry !== null)
  const duplicateIds = new Set(
    observedEntries
      .filter((entry, idx) =>
        observedEntries.some((other, j) => j !== idx && other.id === entry.id)
      )
      .map((entry) => entry.id)
  )
  const uniqueEntries = observedEntries.filter((entry) => !duplicateIds.has(entry.id))
  const observedIds = new Set(uniqueEntries.map((entry) => entry.id))
  const contiguousPrefix =
    !uncertain &&
    uniqueEntries.length > 0 &&
    duplicateIds.size === 0 &&
    normalized.slice(0, uniqueEntries.length).every((id) => typeof id === 'string')

  let records: PickedAugmentRecord[] = [...(state.pickedAugments ?? [])]
  const rounds = state.pickRounds ?? []
  let changed = false

  // Phase 1 (P0-03): On a complete, contiguous, unambiguous reading of the player's row,
  // revoke stale `auto-inferred` records that are demonstrably absent from the scoreboard.
  if (contiguousPrefix) {
    const surviving: PickedAugmentRecord[] = []
    for (const record of records) {
      if (record.source === 'auto-inferred' && !observedIds.has(record.augmentId)) {
        changed = true
        continue
      }
      surviving.push(record)
    }
    records = surviving
  }

  // Phase 2: Upgrade held records and recover missing verified holdings from scoreboard slots.
  const usedRoundIds = new Set(records.map((r) => r.roundId).filter(Boolean) as string[])
  for (const { slot, id } of uniqueEntries) {
    const existingIndex = records.findIndex((r) => r.augmentId === id)
    if (existingIndex >= 0) {
      const existing = records[existingIndex]
      if (existing.source === 'user-confirmed' || existing.source === 'simulator') {
        if (existing.boardSlot !== slot) {
          records[existingIndex] = { ...existing, boardSlot: slot }
          changed = true
        }
        continue
      }
      if (existing.source !== 'scoreboard' || existing.boardSlot !== slot) {
        records[existingIndex] = {
          ...existing,
          source: 'scoreboard',
          boardSlot: slot,
          confidence: 0.98,
          evidence: '计分板本人栏连续两次一致'
        }
        changed = true
      }
      continue
    }

    // Never re-add an augment the player explicitly removed or suppressed.
    if (state.suppressedInferredAugmentIds?.includes(id) || state.removedAugment?.id === id) {
      continue
    }
    // Wait for a complete, certain reading before appending newly discovered unseen holdings.
    if (uncertain || records.length >= 6) continue

    const matchedRound = rounds.find(
      (round) =>
        !round.settledByBoard && !usedRoundIds.has(round.roundId) && round.candidateIds.includes(id)
    )
    if (matchedRound) usedRoundIds.add(matchedRound.roundId)
    records.push({
      augmentId: id,
      milestone: matchedRound?.milestone ?? [3, 7, 11, 15, 15, 15][slot],
      source: 'scoreboard',
      confidence: 0.98,
      evidence: '计分板本人栏连续两次一致',
      pickedAt: now,
      boardSlot: slot,
      roundId: matchedRound?.roundId ?? `board-${slot}`,
      ...(matchedRound
        ? { offerId: matchedRound.offerId, candidateIds: [...matchedRound.candidateIds] }
        : {})
    })
    changed = true
  }

  // P1-03: Keep `removedAugment` undo token alive across iconless/unreadable frames; only clear if
  // the deleted augment was re-added or inventory reached the 6-augment cap.
  const removed = state.removedAugment
  const nextRemoved =
    removed && records.length < 6 && !records.some((r) => r.augmentId === removed.id)
      ? removed
      : undefined
  if (removed && !nextRemoved) changed = true

  if (!changed) return state

  const sortOrder = (record: PickedAugmentRecord): number => {
    if (record.boardSlot !== undefined) return record.boardSlot
    const observedSlot = normalized.indexOf(record.augmentId)
    return observedSlot >= 0 && !duplicateIds.has(record.augmentId)
      ? observedSlot
      : 10 + record.milestone
  }
  records.sort((a, b) => sortOrder(a) - sortOrder(b))

  const verifiedRoundIds = new Set(
    records.filter((r) => r.source === 'scoreboard' && r.roundId).map((r) => r.roundId!)
  )
  const pending = state.pendingAugmentConfirmation
  const pendingResolved =
    !pending ||
    records.some((r) => pending.candidateIds.includes(r.augmentId)) ||
    (contiguousPrefix && records.length >= expectedAugmentCount(state.currentLevel))

  return {
    ...state,
    pickedAugments: records,
    pickedAugmentIds: records.map((r) => r.augmentId),
    removedAugment: nextRemoved,
    pickRounds: rounds.map((round) =>
      verifiedRoundIds.has(round.roundId) ? { ...round, settledByBoard: true } : round
    ),
    pendingAugmentConfirmation: pendingResolved ? undefined : pending
  }
}

export class BoardConsensus {
  private owner = ''
  private previous: BoardReading = []
  private last = 0

  sample(state: GameLiveState, read: BoardReading | null, now: number): GameLiveState {
    if (!read) {
      this.previous = []
      this.last = 0
      return state
    }
    const owner = [state.modeSupport?.gameId, state.myHeroId, state.connectionMode].join('|')
    const validPair = this.owner === owner && now - this.last >= 80 && now - this.last <= 700
    if (!validPair) {
      this.owner = owner
      this.previous = [...read]
      this.last = now
      return state
    }
    const confirmed: BoardReading = Array.from({ length: 6 }, (_, index) => {
      const prev = this.previous[index]
      const cur = read[index]
      return prev === cur ? cur : null
    })
    this.previous = [...read]
    this.last = now
    return mergeBoard(state, confirmed, now)
  }
}
