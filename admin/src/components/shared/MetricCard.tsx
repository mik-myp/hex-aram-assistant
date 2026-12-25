import type { ComponentType, ReactNode } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

interface MetricCardProps {
  title: string
  value: ReactNode
  subtitle?: ReactNode
  icon?: ComponentType<{ className?: string }>
  badge?: ReactNode
  progress?: number
  tone?: 'default' | 'primary' | 'destructive' | 'cyan'
}

export function MetricCard({
  title,
  value,
  subtitle,
  icon: Icon,
  badge,
  progress,
  tone = 'default'
}: MetricCardProps) {
  return (
    <Card className="hex-panel gap-3 py-5">
      <CardHeader className="flex flex-row items-center justify-between gap-2 px-5 pb-0">
        <CardTitle className="text-xs font-medium text-muted-foreground">{title}</CardTitle>
        {Icon ? (
          <Icon
            className={cn(
              'size-4 shrink-0',
              tone === 'destructive' && 'text-destructive',
              tone === 'primary' && 'text-primary',
              tone === 'cyan' && 'text-[var(--hextech-cyan)]',
              tone === 'default' && 'text-muted-foreground'
            )}
          />
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div
            className={cn(
              'font-runeterra text-2xl font-bold tabular-nums',
              tone === 'destructive' && 'text-destructive',
              tone === 'primary' && 'text-primary',
              tone === 'cyan' && 'text-[var(--hextech-cyan)]'
            )}
          >
            {value}
          </div>
          {badge}
        </div>
        {typeof progress === 'number' ? <Progress value={progress} /> : null}
        {subtitle ? <div className="text-xs text-muted-foreground">{subtitle}</div> : null}
      </CardContent>
    </Card>
  )
}
