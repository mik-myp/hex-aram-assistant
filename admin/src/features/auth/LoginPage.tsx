import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRoundIcon, MoonIcon, SparklesIcon, SunIcon } from 'lucide-react'
import { toast } from 'sonner'
import { adminApi, AdminApiError } from '@/api/client'
import { useAdminTheme } from '@/hooks/useTheme'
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

export function LoginPage() {
  const queryClient = useQueryClient()
  const { theme, toggleTheme } = useAdminTheme()
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const loginMutation = useMutation({
    mutationFn: () => adminApi.login(username.trim(), password),
    onSuccess: (data) => {
      setErrorMsg(null)
      queryClient.setQueryData(['admin', 'session'], data.session)
      toast.success(`欢迎回来，${data.session.username}`)
    },
    onError: (error) => {
      const msg = error instanceof AdminApiError ? error.message : '登录失败，请检查网络连接'
      setErrorMsg(msg)
      toast.error(msg)
    }
  })

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!username.trim() || !password) {
      setErrorMsg('请输入管理员账号与密码')
      return
    }
    loginMutation.mutate()
  }

  return (
    <div className="relative flex h-svh w-screen items-center justify-center overflow-y-auto bg-background p-4">
      <div className="absolute top-4 right-4">
        <Button type="button" variant="outline" size="sm" onClick={toggleTheme}>
          {theme === 'dark' ? (
            <SunIcon data-icon="inline-start" />
          ) : (
            <MoonIcon data-icon="inline-start" />
          )}
          {theme === 'dark' ? '浅色主题' : '深色主题'}
        </Button>
      </div>
      <div className="flex w-full max-w-md flex-col gap-4">
        <div className="hex-dossier-banner flex items-center gap-3 rounded-xl px-5 py-4">
          <div className="hex-brand-crest flex size-10 shrink-0 items-center justify-center rounded-lg text-primary">
            <SparklesIcon className="size-5" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="font-runeterra text-base font-semibold text-primary">HexBuddy</span>
              <Badge variant="outline" className="text-[11px]">
                Operations
              </Badge>
            </div>
            <span className="text-xs text-muted-foreground">海斗军师 · 独立运维与诊断数据后台</span>
          </div>
        </div>

        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="font-runeterra text-base">管理员身份验证</CardTitle>
            <CardDescription>
              首次部署会在服务器数据库目录生成 24
              位初始密码文件（admin-initial-password.txt），登录后请及时修改。
            </CardDescription>
          </CardHeader>
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <CardContent className="flex flex-col gap-5">
              {errorMsg ? (
                <Alert variant="destructive">
                  <AlertTitle>认证失败</AlertTitle>
                  <AlertDescription>{errorMsg}</AlertDescription>
                </Alert>
              ) : null}
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="admin-username">管理员账号</FieldLabel>
                  <Input
                    id="admin-username"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    disabled={loginMutation.isPending}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="admin-password">密码</FieldLabel>
                  <Input
                    id="admin-password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="请输入初始密码或已修改密码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={loginMutation.isPending}
                  />
                  <FieldDescription>
                    会话采用 HttpOnly + SameSite=Strict Cookie，有效期 7 天。
                  </FieldDescription>
                </Field>
              </FieldGroup>
            </CardContent>
            <CardFooter>
              <Button type="submit" className="w-full" disabled={loginMutation.isPending}>
                {loginMutation.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <KeyRoundIcon data-icon="inline-start" />
                )}
                {loginMutation.isPending ? '正在验证...' : '登录后台'}
              </Button>
            </CardFooter>
          </form>
        </Card>
      </div>
    </div>
  )
}
