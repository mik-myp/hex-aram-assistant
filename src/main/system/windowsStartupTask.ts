import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { logDiag } from '../logger/diagLogger'

const run = promisify(execFile)
export function buildWindowsStartupTaskArgs(enabled: boolean, exePath: string): string[] {
  if (!enabled) return ['/Delete', '/F', '/TN', 'HexBuddyAutoStart']
  const executable = win32.normalize(exePath)
  if (!win32.isAbsolute(executable) || /["\r\n]/.test(executable) || win32.extname(executable).toLowerCase() !== '.exe') {
    throw new Error('Invalid Windows startup executable')
  }
  return ['/Create', '/F', '/SC', 'ONLOGON', '/RL', 'HIGHEST', '/TN', 'HexBuddyAutoStart', '/TR', `"${executable}" --hidden`]
}

/** Also runs at boot to migrate existing registry startup preferences and repair moved portable paths. */
export async function updateWindowsStartupTask(enabled: boolean): Promise<void> {
  if (process.platform !== 'win32' || !app.isPackaged) return
  try {
    app.setLoginItemSettings({ openAtLogin: false })
    const executable = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
    await run('schtasks.exe', buildWindowsStartupTaskArgs(enabled, executable), { windowsHide: true, timeout: 5000 })
    logDiag('STARTUP', `Scheduled logon task enabled=${enabled}`)
  } catch {
    logDiag('STARTUP', `Could not update logon task (enabled=${enabled}); retry from startup settings`)
  }
}
