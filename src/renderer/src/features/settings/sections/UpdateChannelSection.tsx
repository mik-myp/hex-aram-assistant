import React, { useRef, useState } from 'react'
import type { UpdateChannel, UserPreferences } from '@shared/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

interface UpdateChannelSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}

export const UpdateChannelSection: React.FC<UpdateChannelSectionProps> = ({
  prefs,
  onPatchPref,
  onNotify
}) => {
  const [saving, setSaving] = useState(false)
  const saveLock = useRef(false)
  const channel = prefs.updateChannel ?? 'stable'

  const changeChannel = async (next: UpdateChannel): Promise<void> => {
    if (saveLock.current || next === channel) return
    saveLock.current = true
    setSaving(true)
    try {
      if (await onPatchPref({ updateChannel: next })) {
        onNotify('更新渠道已保存，空闲时自动重新检查；旧渠道下载已取消')
      }
    } catch {
      onNotify('更新渠道保存失败，请稍后重试')
    } finally {
      saveLock.current = false
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>软件更新渠道</CardTitle>
          <CardDescription>
            默认仅接收正式版；预发布渠道同时接收正式版和 Beta / RC 中的较新版本。
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ToggleGroup
          aria-label="软件更新渠道"
          value={[channel]}
          disabled={saving}
          onValueChange={(values) => {
            const next = values[0]
            if (next === 'stable' || next === 'prerelease') void changeChannel(next)
          }}
        >
          <ToggleGroupItem value="stable">正式版（推荐）</ToggleGroupItem>
          <ToggleGroupItem value="prerelease">预发布版（尝鲜）</ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">
          预发布版本可能存在尚未发现的问题。切回正式版不会自动降级当前软件，请等待更高版本的正式版。
          切换渠道会清除旧更新状态并取消进行中的下载，选人和对局中暂缓联网检查。
        </p>
      </CardContent>
    </Card>
  )
}
