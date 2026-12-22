import React from 'react'
import { buildPerformancePresentation } from '@shared/perfPresentation'
import type { PerfTelemetrySnapshot } from '@shared/perfTypes'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export const PerformanceDiagnosticsSection: React.FC<{ snapshot?: PerfTelemetrySnapshot }> = ({
  snapshot
}) => {
  const presentation = buildPerformancePresentation(snapshot)
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>对局性能摘要</CardTitle>
          <CardDescription>{presentation.session}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-xs">
        {presentation.displays && <p>显示器：{presentation.displays}</p>}
        <dl className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {presentation.metrics.map((metric) => (
            <div key={metric.label} className="rounded border border-border p-3">
              <dt className="text-muted-foreground">{metric.label}</dt>
              <dd className="mt-1 font-semibold tabular-nums">{metric.value}</dd>
              <dd className="mt-1 text-muted-foreground">{metric.detail}</dd>
            </div>
          ))}
        </dl>
        {presentation.notices.length > 0 && (
          <ul className="list-disc pl-5 space-y-1 text-amber-200">
            {presentation.notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground leading-relaxed">{presentation.limitation}</p>
      </CardContent>
    </Card>
  )
}
