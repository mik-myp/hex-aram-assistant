import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2Icon, KeyRoundIcon, ShieldCheckIcon } from 'lucide-react'
import { toast } from 'sonner'
import { adminApi, AdminApiError } from '@/api/client'
import type { AdminSession } from '@/api/types'
import { PageBanner } from '@/components/shared/PageBanner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { formatDateTime } from '@/lib/format'

interface SecurityPageProps {
  session: AdminSession
}

export function SecurityPage({ session }: SecurityPageProps) {
  const queryClient = useQueryClient()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  const changeMutation = useMutation({
    mutationFn: () => adminApi.changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      const msg = '密码修改成功！服务器已自动删除初始明文密码文件并吊销其余设备的旧会话。'
      setMessage({ type: 'success', text: msg })
      toast.success('管理员密码已更新')
      void queryClient.invalidateQueries({ queryKey: ['admin', 'session'] })
    },
    onError: (error) => {
      const msg = error instanceof AdminApiError ? error.message : '修改密码失败'
      setMessage({ type: 'error', text: msg })
      toast.error(msg)
    }
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!currentPassword) {
      setMessage({ type: 'error', text: '请输入当前密码' })
      return
    }
    if (newPassword.length < 10) {
      setMessage({ type: 'error', text: '新密码长度至少为 10 位' })
      return
    }
    if (newPassword !== confirmPassword) {
      setMessage({ type: 'error', text: '两次输入的新密码不一致' })
      return
    }
    setMessage(null)
    changeMutation.mutate()
  }

  return (
    <div className="flex flex-col gap-6">
      <PageBanner
        eyebrow="ADMIN ACCESS & CREDENTIALS"
        title="账号与安全设置"
        badge={session.mustChangePassword ? '待改初始密码' : '已安全加固'}
        description={`当前登录账号：${session.username} · 会话有效期至 ${formatDateTime(session.expiresAt)}`}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="hex-panel lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">修改管理员密码</CardTitle>
            <CardDescription>
              密码使用独立随机盐值 scrypt 哈希存于 SQLite，改密时立即吊销其它已登录设备。
            </CardDescription>
          </CardHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <CardContent className="flex flex-col gap-5">
              {message ? (
                <Alert variant={message.type === 'error' ? 'destructive' : 'default'}>
                  {message.type === 'success' ? <CheckCircle2Icon /> : null}
                  <AlertTitle>{message.type === 'error' ? '操作失败' : '修改成功'}</AlertTitle>
                  <AlertDescription>{message.text}</AlertDescription>
                </Alert>
              ) : null}

              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="current-password">当前密码</FieldLabel>
                  <Input
                    id="current-password"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={changeMutation.isPending}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="new-password">新密码</FieldLabel>
                  <Input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="至少 10 位，建议混合大小写字母、数字与符号"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={changeMutation.isPending}
                  />
                  <FieldDescription>长度限制 10~128 位。</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="confirm-password">确认新密码</FieldLabel>
                  <Input
                    id="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={changeMutation.isPending}
                  />
                </Field>
              </FieldGroup>
            </CardContent>
            <CardFooter>
              <Button type="submit" disabled={changeMutation.isPending}>
                {changeMutation.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <KeyRoundIcon data-icon="inline-start" />
                )}
                {changeMutation.isPending ? '正在更新...' : '确认修改密码'}
              </Button>
            </CardFooter>
          </form>
        </Card>

        <Card className="hex-panel h-fit lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheckIcon className="size-4 text-[var(--hextech-cyan)]" />
              安全策略说明
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-xs text-muted-foreground">
            <div className="hex-panel-subtle flex items-center justify-between rounded-md px-3 py-2">
              <span>Cookie 属性</span>
              <Badge variant="outline" className="font-mono">
                HttpOnly · SameSite=Strict
              </Badge>
            </div>
            <div className="hex-panel-subtle flex items-center justify-between rounded-md px-3 py-2">
              <span>密码哈希算法</span>
              <Badge variant="outline" className="font-mono">
                scrypt (N=16384)
              </Badge>
            </div>
            <div className="hex-panel-subtle flex items-center justify-between rounded-md px-3 py-2">
              <span>初始明文凭证</span>
              <Badge variant="outline" className="font-mono">
                改密后自动销毁
              </Badge>
            </div>
            <p className="leading-relaxed">
              后台所有接口均独立限流且与公开统计、上报通道隔离；前端静态托管于 Caddy 并强制启用
              X-Frame-Options: DENY 与 no-store 缓存策略。
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
