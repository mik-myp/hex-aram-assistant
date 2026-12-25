import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'

interface PageBannerProps {
  eyebrow?: string
  title: string
  description: string
  badge?: string
  actions?: ReactNode
}

export function PageBanner({ eyebrow, title, description, badge, actions }: PageBannerProps) {
  return (
    <section className="hex-dossier-banner flex flex-wrap items-center justify-between gap-5 rounded-xl px-6 py-5">
      <div className="flex min-w-0 flex-col gap-1.5">
        {eyebrow ? (
          <span className="text-[11px] font-medium tracking-widest text-primary/80 uppercase">
            {eyebrow}
          </span>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-runeterra text-lg font-semibold text-foreground">{title}</h1>
          {badge ? (
            <Badge variant="outline" className="font-mono text-xs">
              {badge}
            </Badge>
          ) : null}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>
      ) : null}
    </section>
  )
}
