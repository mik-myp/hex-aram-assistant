const CRITICAL_DIAG_LINE_RE =
  /\[WIN32\]|\[OCR\] winrt-helper-error\b|\[CAPTURE\] GDI local capture init failed|\[HUD\] degraded-bounds\b|\[CHILD-PROCESS\]|\[RENDERER\]|\[GPU-FALLBACK\]/
const EXP_LINE_RE = /\[EXP-(?:LCU|SPELL|ITEMS|FLOW|BENCH|SNIPE)\]/

export function isChampSelectDiagnosticLine(line: string): boolean {
  return (
    /\[HUD-CHAMP\]|\[LCU\] ChampSelect\b|\[LCU-CATALOG\]|\[EXP-(?:LCU|SPELL|ITEMS|FLOW|BENCH|SNIPE)\]/.test(
      line
    ) || CRITICAL_DIAG_LINE_RE.test(line)
  )
}

export function selectDiagnosticLogLines(
  recent: string[],
  champSelect: string[],
  limit: number
): string[] {
  const uniqueChamp = [...new Set(champSelect)]
  const reservedBudget = Math.floor(limit * 0.4)
  // Always keep critical Win32/WinRT init & GPU/renderer crash context and recent [EXP-*] write logs
  // so hours of idle LCU discovery or not-foreground lines cannot evict them.
  const criticalBudget = Math.min(6, reservedBudget)
  const criticalLines = uniqueChamp
    .filter((line) => CRITICAL_DIAG_LINE_RE.test(line))
    .slice(-criticalBudget)
  const criticalSet = new Set(criticalLines)
  const remainingAfterCritical = reservedBudget - criticalLines.length
  const expBudget = Math.min(Math.max(4, Math.floor(reservedBudget * 0.4)), remainingAfterCritical)
  const expLines = uniqueChamp
    .filter((line) => !criticalSet.has(line) && EXP_LINE_RE.test(line))
    .slice(-expBudget)
  const keptSet = new Set([...criticalLines, ...expLines])
  const otherChamp = uniqueChamp
    .filter((line) => !keptSet.has(line))
    .slice(-(reservedBudget - keptSet.size))
  const reserved = [...criticalLines, ...expLines, ...otherChamp]
  const reservedSet = new Set(reserved)
  const tail = recent.filter((line) => !reservedSet.has(line)).slice(-(limit - reserved.length))
  return [...reserved, ...tail].sort((first, second) =>
    first.slice(0, 24).localeCompare(second.slice(0, 24))
  )
}
