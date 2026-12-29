export interface AdminSession {
  username: string
  mustChangePassword: boolean
  expiresAt: number
}

export type DiagnosticGroupStatus = 'open' | 'resolved' | 'ignored'

export interface DiagnosticGroupRow {
  groupKey: string
  version: string
  category: string
  kind: string
  fingerprint: string
  sampleTitle: string
  issueUrl: string | null
  status: DiagnosticGroupStatus
  totalCount: number
  uniqueClients: number
  firstSeenAt: number
  lastSeenAt: number
}

export interface DiagnosticSampleRow {
  reportId: string
  groupKey: string
  version: string
  category: string
  kind: string
  description: string
  summary: Record<string, Record<string, string | number | boolean>>
  logs: string[]
  issueUrl: string | null
  createdAt: number
}

export interface DiagnosticGroupDetail {
  group: DiagnosticGroupRow
  samples: DiagnosticSampleRow[]
}

export interface DiagnosticsListResponse {
  groups: DiagnosticGroupRow[]
  availableVersions: string[]
  counts: {
    open: number
    resolved: number
    ignored: number
    totalSamples30d: number
  }
}

export interface UsageTelemetrySummary {
  schemaVersion: 1
  windowDays: number
  generatedAt: string
  totals: {
    uniqueClientDays: number
    profileSamples: number
    versions: Record<string, number>
    counters: Record<string, number>
    augmentAdoption: {
      totalRankedPicks: number
      rank1Pct: number
      rank2Pct: number
      rank3Pct: number
      unrankedPct: number
    }
    ocrPathShare: {
      totalHits: number
      iconFastPct: number
      iconFusionPct: number
      winrtPct: number
      tesseractPct: number
    }
    augmentAudit?: {
      auditedMatches: number
      exactMatchPct: number
      truthTotal: number
      recallPct: number
      precisionPct: number
      missPct: number
      falsePositivePct: number
      autoInferredPrecisionPct: number
    }
  }
  profileDistribution: {
    enums: Record<string, Record<string, number>>
    booleans: Record<string, { enabled: number; total: number; rate: number }>
  }
  daily: Array<{
    dayKey: string
    activeClients: number
    counters: Record<string, number>
  }>
}

export interface AdminOverviewResponse {
  generatedAt: string
  service: {
    catalogPatch: string
    activePatch: string | null
    activePatchMatches: number
    minLatestMatches: number
    totalMatches: number
    dbSizeMb: number | null
    memoryRssMb: number
    uptimeSec: number
    backup: {
      ok: boolean
      lastBackupAt: string
      fileName: string
      sizeBytes: number
      retentionDays: number
      retainedCount: number
    } | null
    patches: Array<{ patch: string; matchesCount: number }>
  }
  diagnosticsCounts: {
    open: number
    resolved: number
    ignored: number
    totalSamples30d: number
  }
  diagnosticsAnalytics: {
    daily: Array<{
      dayKey: string
      samples: number
      uniqueClients: number
      crashSamples: number
    }>
    byVersion: Array<{
      version: string
      openGroups: number
      totalGroups: number
      samples: number
    }>
    byCategory: Array<{
      category: string
      openGroups: number
      samples: number
    }>
  }
  recentDiagnostics: DiagnosticGroupRow[]
  telemetry: UsageTelemetrySummary
}

export interface CnStatsHeroRow {
  heroId: string
  games: number
  wins: number
  winRate: number
  augmentCount: number
  styleCount: number
  styles: string[]
}

export interface CnStatsExplorerResponse {
  targetPatch: string | null
  catalogPatch: string
  minLatestMatches: number
  patches: Array<{
    patch: string
    matchesCount: number
    lastIngestedAt: number
  }>
  summary: Record<string, unknown> | null
  styleBuildHeroes: number
  decisionHeroes?: number
  heroes: CnStatsHeroRow[]
}

export interface CnHeroDetailResponse {
  patch: string
  heroId: string
  games: number
  wins: number
  winRate: number
  augments: Array<{ augmentId: string; games: number; wins: number; winRate: number }>
  items: Array<{ itemId: string; games: number; wins: number; winRate: number }>
  styleBuilds: Array<{
    style: string
    games: number
    wins: number
    winRate: number
    items: Array<{ itemId: string; games: number; wins: number; winRate: number }>
  }>
  skillOrder: unknown
}
