import { useIsFetching, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ActivityIcon,
  BarChart3Icon,
  BugIcon,
  ChevronsUpDownIcon,
  DatabaseIcon,
  KeyRoundIcon,
  LogOutIcon,
  MoonIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  SparklesIcon,
  SunIcon
} from 'lucide-react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { adminApi } from '@/api/client'
import type { AdminSession } from '@/api/types'
import { useAdminTheme } from '@/hooks/useTheme'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger
} from '@/components/ui/sidebar'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

interface AdminShellProps {
  session: AdminSession
  days: number
  onDaysChange: (days: number) => void
}

const OPERATIONS_NAV = [
  { to: '/', label: '系统总览', icon: ActivityIcon },
  { to: '/diagnostics', label: '诊断与日志', icon: BugIcon },
  { to: '/telemetry', label: '使用埋点', icon: BarChart3Icon },
  { to: '/cn-stats', label: '国服众包', icon: DatabaseIcon }
] as const

const SYSTEM_NAV = [{ to: '/security', label: '账号与安全', icon: KeyRoundIcon }] as const

const ROUTE_TITLES: Record<string, string> = {
  '/': '系统总览',
  '/diagnostics': '诊断与日志',
  '/telemetry': '使用埋点',
  '/cn-stats': '国服众包',
  '/security': '账号与安全'
}

export function AdminShell({ session, days, onDaysChange }: AdminShellProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const fetchingCount = useIsFetching({ queryKey: ['admin'] })
  const { theme, toggleTheme } = useAdminTheme()

  // Lightweight subscription to cached overview counts for live sidebar badge
  const overviewQuery = useQuery({
    queryKey: ['admin', 'overview', days],
    queryFn: () => adminApi.getOverview(days),
    staleTime: 30_000
  })

  const logoutMutation = useMutation({
    mutationFn: () => adminApi.logout(),
    onSuccess: () => {
      toast.success('已安全退出管理员会话')
    },
    onSettled: () => {
      queryClient.setQueryData(['admin', 'session'], null)
      queryClient.removeQueries({ predicate: (q) => q.queryKey[1] !== 'session' })
    }
  })

  const handleRefreshAll = async () => {
    await queryClient.invalidateQueries({
      predicate: (q) => q.queryKey[0] === 'admin' && q.queryKey[1] !== 'session'
    })
    toast.success('后台数据已同步')
  }

  const openIssuesCount = overviewQuery.data?.diagnosticsCounts.open ?? 0
  const currentTitle = ROUTE_TITLES[location.pathname] ?? '系统总览'
  const showWindowPicker = location.pathname === '/' || location.pathname === '/telemetry'
  const userInitial = session.username.slice(0, 2).toUpperCase()

  return (
    <TooltipProvider>
      <SidebarProvider className="h-svh overflow-hidden">
        <Sidebar collapsible="icon" variant="sidebar">
          <SidebarHeader className="border-b border-sidebar-border p-2">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="lg"
                  tooltip="HexBuddy 运维后台"
                  className="group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:justify-center"
                  render={<Link to="/" />}
                >
                  <div className="hex-brand-crest flex size-8 shrink-0 items-center justify-center rounded-lg text-primary">
                    <SparklesIcon className="size-4" />
                  </div>
                  <div className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
                    <span className="font-runeterra truncate text-sm font-semibold text-primary">
                      HexBuddy
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      海斗军师 · 运维数据台
                    </span>
                  </div>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>

          <SidebarContent className="hex-scroll gap-3 py-2">
            <SidebarGroup>
              <SidebarGroupLabel className="mb-1">数据与诊断</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1.5">
                  {OPERATIONS_NAV.map((item) => {
                    const Icon = item.icon
                    const isActive =
                      item.to === '/'
                        ? location.pathname === '/'
                        : location.pathname.startsWith(item.to)
                    return (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          isActive={isActive}
                          tooltip={item.label}
                          className="h-9 group-data-[collapsible=icon]:mx-auto"
                          render={<Link to={item.to} />}
                        >
                          <Icon />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                        {item.to === '/diagnostics' && openIssuesCount > 0 ? (
                          <SidebarMenuBadge className="bg-destructive/20 text-destructive">
                            {openIssuesCount}
                          </SidebarMenuBadge>
                        ) : null}
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            <SidebarGroup>
              <SidebarGroupLabel className="mb-1">系统管理</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-1.5">
                  {SYSTEM_NAV.map((item) => {
                    const Icon = item.icon
                    const isActive = location.pathname.startsWith(item.to)
                    return (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          isActive={isActive}
                          tooltip={item.label}
                          className="h-9 group-data-[collapsible=icon]:mx-auto"
                          render={<Link to={item.to} />}
                        >
                          <Icon />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                        {session.mustChangePassword ? (
                          <SidebarMenuBadge className="bg-destructive/20 text-destructive">
                            !
                          </SidebarMenuBadge>
                        ) : null}
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          <SidebarFooter className="border-t border-sidebar-border p-2">
            <SidebarMenu>
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <SidebarMenuButton
                        size="lg"
                        className="group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:justify-center"
                        tooltip={`当前账号：${session.username}`}
                      />
                    }
                  >
                    <Avatar className="size-8 shrink-0 rounded-md border border-border">
                      <AvatarFallback className="rounded-md bg-secondary text-xs font-semibold text-primary">
                        {userInitial}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex min-w-0 flex-1 flex-col text-left leading-tight group-data-[collapsible=icon]:hidden">
                      <span className="truncate text-xs font-medium">{session.username}</span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {session.mustChangePassword ? '待改初始密码' : '管理员会话有效'}
                      </span>
                    </div>
                    <ChevronsUpDownIcon className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="start" className="w-52">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>管理员 · {session.username}</DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => void navigate('/security')}>
                        <KeyRoundIcon />
                        账号与修改密码
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={logoutMutation.isPending}
                        onClick={() => logoutMutation.mutate()}
                      >
                        <LogOutIcon />
                        退出登录
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
          <SidebarRail />
        </Sidebar>

        <SidebarInset className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
          <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-card/85 px-5 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-3">
              <SidebarTrigger />
              <Separator orientation="vertical" className="h-4" />
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem className="hidden sm:inline-flex">
                    <BreadcrumbLink render={<Link to="/" />}>HexBuddy 后台</BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden sm:inline-flex" />
                  <BreadcrumbItem>
                    <BreadcrumbPage className="font-medium text-foreground">
                      {currentTitle}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
              <Kbd className="hidden md:inline-flex">⌘B</Kbd>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {showWindowPicker ? (
                <div className="flex items-center gap-2">
                  <span className="hidden text-xs text-muted-foreground sm:inline">统计周期</span>
                  <ToggleGroup
                    value={[String(days)]}
                    onValueChange={(next) => {
                      const picked = Number(next[0])
                      if ((picked === 7 || picked === 14 || picked === 30) && picked !== days) {
                        onDaysChange(picked)
                        toast.info(`已切换至近 ${picked} 天数据窗口`)
                      }
                    }}
                    size="sm"
                    variant="outline"
                    spacing={1}
                  >
                    <ToggleGroupItem value="7">近 7 天</ToggleGroupItem>
                    <ToggleGroupItem value="14">近 14 天</ToggleGroupItem>
                    <ToggleGroupItem value="30">近 30 天</ToggleGroupItem>
                  </ToggleGroup>
                </div>
              ) : null}

              {overviewQuery.data?.service.activePatch ? (
                <Badge variant="outline" className="hidden font-mono text-xs lg:inline-flex">
                  补丁 {overviewQuery.data.service.activePatch}
                </Badge>
              ) : null}

              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
                      onClick={() => {
                        const next = theme === 'dark' ? 'light' : 'dark'
                        toggleTheme()
                        toast.info(next === 'light' ? '已切换至浅色主题' : '已切换至深色主题')
                      }}
                    />
                  }
                >
                  {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
                </TooltipContent>
              </Tooltip>

              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleRefreshAll()}
                disabled={fetchingCount > 0}
              >
                <RefreshCwIcon
                  data-icon="inline-start"
                  className={fetchingCount > 0 ? 'animate-spin' : undefined}
                />
                {fetchingCount > 0 ? '同步中' : '刷新'}
              </Button>
            </div>
          </header>

          <main className="hex-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 p-6 md:p-7">
              {session.mustChangePassword ? (
                <Alert variant="destructive">
                  <ShieldAlertIcon />
                  <AlertTitle>检测到仍在使用首次部署自动生成的初始密码</AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      请尽快修改密码；改密成功后服务器将自动删除明文文件 admin-initial-password.txt
                      并吊销其余设备的旧会话。
                    </span>
                    <Button size="sm" variant="outline" onClick={() => void navigate('/security')}>
                      立即修改密码
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}

              <Outlet />
            </div>
          </main>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
