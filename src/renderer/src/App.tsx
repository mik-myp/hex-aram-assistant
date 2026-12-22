import React, { Suspense, lazy } from 'react'

const MiniOverlay = lazy(() =>
  import('./features/hud/MiniOverlay').then((m) => ({ default: m.MiniOverlay }))
)
const MainWorkspace = lazy(() =>
  import('./MainWorkspace').then((m) => ({ default: m.MainWorkspace }))
)

export const App: React.FC = () => {
  const isMini = window.location.hash === '#mini'
  return (
    <Suspense
      fallback={
        isMini ? null : (
          <div className="h-screen w-screen flex items-center justify-center bg-background text-primary text-sm">
            正在加载海斗攻略图鉴...
          </div>
        )
      }
    >
      {isMini ? <MiniOverlay /> : <MainWorkspace />}
    </Suspense>
  )
}
