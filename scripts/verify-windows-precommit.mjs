import { spawnSync } from 'node:child_process'

const isWindowsHost = process.platform === 'win32'
const pnpmCmd = isWindowsHost ? 'pnpm.cmd' : 'pnpm'
const testsOnly = process.argv.includes('--tests-only')

function runStep(label, args, extraEnv = {}) {
  console.log(`\n[check:win] ${label}...`)
  const result = spawnSync(pnpmCmd, args, {
    stdio: 'inherit',
    shell: isWindowsHost,
    env: { ...process.env, ...extraEnv }
  })
  if (result.error) {
    console.error(`[check:win] Failed to run "${label}": ${result.error.message}`)
    process.exit(1)
  }
  if (result.status !== 0) {
    console.error(`\n❌ [check:win] "${label}" 失败（退出码 ${result.status ?? 1}），已阻断提交。`)
    process.exit(result.status ?? 1)
  }
}

if (testsOnly) {
  runStep('Windows (win32) 平台模拟单测', ['exec', 'vitest', 'run'], {
    HEXBUDDY_TARGET_PLATFORM: 'win32'
  })
  process.exit(0)
}

runStep('1/7 架构与跨平台隔离门禁 (check:arch)', ['check:arch'])
runStep('2/7 补丁数据规则巡检 (check:rules)', ['check:rules'])
runStep('3/7 Oxlint 静态检查 (lint)', ['lint'])
runStep('4/7 Oxfmt 代码格式检查 (format:check)', ['format:check'])
runStep('5/7 TypeScript 双端与后台类型检查 (typecheck)', ['typecheck'])
runStep('5.5/7 运维后台 TypeScript 检查 (typecheck:admin)', ['typecheck:admin'])
runStep('6/7 Windows (win32) 平台全量回归测试 (vitest)', ['exec', 'vitest', 'run'], {
  HEXBUDDY_TARGET_PLATFORM: 'win32'
})
runStep('7/7 Electron 生产构建验证 (build)', ['build'])

console.log('\n✓ [check:win] Windows 提交前全量验证通过。')
