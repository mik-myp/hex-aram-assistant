export function isChampSelectDiagnosticLine(line: string): boolean {
  return /\[HUD-CHAMP\]|\[LCU\] ChampSelect\b|\[LCU-CATALOG\]|\[EXP-(?:LCU|SPELL|ITEMS|FLOW|BENCH|SNIPE)\]/.test(
    line
  )
}

export function selectDiagnosticLogLines(
  recent: string[],
  champSelect: string[],
  limit: number
): string[] {
  const reserved = [...new Set(champSelect)].slice(-Math.floor(limit * 0.4))
  const reservedSet = new Set(reserved)
  const tail = recent.filter((line) => !reservedSet.has(line)).slice(-(limit - reserved.length))
  return [...reserved, ...tail].sort((first, second) =>
    first.slice(0, 24).localeCompare(second.slice(0, 24))
  )
}
