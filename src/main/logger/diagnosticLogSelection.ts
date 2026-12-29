const EXP_LINE_RE = /\[EXP-(?:LCU|SPELL|ITEMS|FLOW|BENCH|SNIPE)\]/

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
  const uniqueChamp = [...new Set(champSelect)]
  const reservedBudget = Math.floor(limit * 0.4)
  // Always keep recent [EXP-*] write logs so hours of idle LCU discovery lines cannot evict them.
  const expBudget = Math.min(Math.max(4, Math.floor(reservedBudget * 0.4)), reservedBudget)
  const expLines = uniqueChamp.filter((line) => EXP_LINE_RE.test(line)).slice(-expBudget)
  const expSet = new Set(expLines)
  const otherChamp = uniqueChamp
    .filter((line) => !expSet.has(line))
    .slice(-(reservedBudget - expLines.length))
  const reserved = [...expLines, ...otherChamp]
  const reservedSet = new Set(reserved)
  const tail = recent.filter((line) => !reservedSet.has(line)).slice(-(limit - reserved.length))
  return [...reserved, ...tail].sort((first, second) =>
    first.slice(0, 24).localeCompare(second.slice(0, 24))
  )
}
