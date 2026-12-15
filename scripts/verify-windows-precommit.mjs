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

runStep('1/5 架构与跨平台隔离门禁 (check:arch)', ['check:arch'])
runStep('2/5 补丁数据规则巡检 (check:rules)', ['check:rules'])
runStep('3/5 TypeScript 双端类型检查 (typecheck)', ['typecheck'])
runStep('4/5 Windows (win32) 平台全量回归测试 (vitest)', ['exec', 'vitest', 'run'], {
  HEXBUDDY_TARGET_PLATFORM: 'win32'
})
runStep('5/5 Electron 生产构建验证 (build)', ['build'])

console.log('\n✓ [check:win] Windows 提交前全量验证通过。')
