import { createRequire } from 'node:module'
import { logDiag } from '../logger/diagLogger'

export interface KoffiLib {
  func: (signature: string) => (...args: never[]) => unknown
}

export interface KoffiModule {
  struct: (name: string, def: Record<string, unknown>) => unknown
  array: (elementType: string, length: number) => unknown
  sizeof: (type: unknown) => number
  load: (dllName: string) => KoffiLib
  address: (ptr: unknown) => bigint
}

export interface Win32ProcessEntry {
  dwSize: number
  cntUsage: number
  th32ProcessID: number
  th32DefaultHeapID: bigint
  th32ModuleID: number
  cntThreads: number
  th32ParentProcessID: number
  pcPriClassBase: number
  dwFlags: number
  szExeFile: Uint16Array
}

export interface Win32ProcessInfo {
  pid: number
  exeName: string
}

export interface Win32Bindings {
  GetAsyncKeyState: (key: number) => number
  GetCursorPos: (point: { x: number; y: number }) => number
  FindWindowW: (lpClassName: string | null, lpWindowName: string | null) => unknown
  FindWindowExW: (
    parent: unknown,
    after: unknown,
    className: string | null,
    title: string | null
  ) => unknown
  GetClientRect: (
    hWnd: unknown,
    lpRect: { left: number; top: number; right: number; bottom: number }
  ) => number
  ClientToScreen: (hWnd: unknown, lpPoint: { x: number; y: number }) => number
  IsIconic: (hWnd: unknown) => number
  IsWindowVisible: (hWnd: unknown) => number
  GetForegroundWindow: () => unknown
  GetWindowThreadProcessId: (hWnd: unknown, lpdwProcessId: [number]) => number
  CreateToolhelp32Snapshot: (dwFlags: number, th32ProcessID: number) => unknown
  Process32FirstW: (hSnapshot: unknown, lppe: Win32ProcessEntry) => number
  Process32NextW: (hSnapshot: unknown, lppe: Win32ProcessEntry) => number
  SetWindowPos: (
    hWnd: unknown,
    hWndInsertAfter: number,
    x: number,
    y: number,
    cx: number,
    cy: number,
    uFlags: number
  ) => number
  GetCurrentProcess: () => unknown
  OpenProcess: (dwDesiredAccess: number, bInheritHandle: number, dwProcessId: number) => unknown
  CloseHandle: (hObject: unknown) => number
  QueryFullProcessImageNameW: (
    hProcess: unknown,
    dwFlags: number,
    lpExeName: Buffer,
    lpdwSize: [number]
  ) => number
  QueryUnbiasedInterruptTime?: (unbiasedTime: Buffer) => number
  OpenProcessToken: (
    ProcessHandle: unknown,
    DesiredAccess: number,
    TokenHandle: [unknown]
  ) => number
  GetTokenInformation: (
    TokenHandle: unknown,
    TokenInformationClass: number,
    TokenInformation: Buffer,
    TokenInformationLength: number,
    ReturnLength: [number]
  ) => number
}

export const PROCESS_QUERY_INFORMATION = 0x0400
export const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
export const TOKEN_QUERY = 0x0008
export const TOKEN_ELEVATION_CLASS = 20

const nodeRequire = createRequire(import.meta.url)

let koffiMod: KoffiModule | null = null
let win32: Win32Bindings | null = null
let win32InitFailed = false
let win32InitError: string | null = null
let structsDefined = false
let processEntryType: unknown = null

function formatSanitizedWin32Error(stage: 'koffi-load' | 'win32-init', err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
      ? err.code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32)
      : ''
  const rawMessage = err instanceof Error ? err.message : String(err)
  const sanitized = rawMessage
    .replace(/(?:\\\\\?\\)?[a-z]:[\\/][^\r\n"'<>|]*/gi, '<path>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return `${stage}${code ? `:${code}` : ''}${sanitized ? ` (${sanitized})` : ''}`
}

export function isWin32NativeUnavailable(): boolean {
  return process.platform === 'win32' && win32InitFailed
}

export function getWin32InitError(): string | null {
  return win32InitError
}

export function loadKoffiSafe(): KoffiModule | null {
  if (koffiMod) return koffiMod
  try {
    koffiMod = nodeRequire('koffi') as KoffiModule
    return koffiMod
  } catch (err) {
    win32InitFailed = true
    win32InitError ??= formatSanitizedWin32Error('koffi-load', err)
    logDiag('WIN32', `koffi load failed, falling back safely: ${win32InitError}`)
    return null
  }
}

export function getWin32(): Win32Bindings | null {
  if (process.platform !== 'win32' || win32InitFailed) return null
  if (win32) return win32

  const koffi = loadKoffiSafe()
  if (!koffi) return null

  try {
    if (!structsDefined) {
      koffi.struct('WIN32_RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' })
      koffi.struct('WIN32_POINT', { x: 'int32', y: 'int32' })
      processEntryType = koffi.struct('HEXBUDDY_PROCESSENTRY32W', {
        dwSize: 'uint32',
        cntUsage: 'uint32',
        th32ProcessID: 'uint32',
        th32DefaultHeapID: 'uintptr_t',
        th32ModuleID: 'uint32',
        cntThreads: 'uint32',
        th32ParentProcessID: 'uint32',
        pcPriClassBase: 'int32',
        dwFlags: 'uint32',
        szExeFile: koffi.array('uint16_t', 260)
      })
      structsDefined = true
    }

    const user32 = koffi.load('user32.dll')
    const kernel32 = koffi.load('kernel32.dll')
    const advapi32 = koffi.load('advapi32.dll')

    try {
      const shcore = koffi.load('shcore.dll')
      const SetProcessDpiAwareness = shcore.func(
        'int32 __stdcall SetProcessDpiAwareness(int32 value)'
      ) as (value: number) => number
      SetProcessDpiAwareness(2)
    } catch {
      // Already set by Electron manifest or unsupported on older OS
    }

    win32 = {
      GetAsyncKeyState: user32.func(
        'int16 __stdcall GetAsyncKeyState(int32 vKey)'
      ) as Win32Bindings['GetAsyncKeyState'],
      GetCursorPos: user32.func(
        'int32 __stdcall GetCursorPos(_Out_ WIN32_POINT *point)'
      ) as Win32Bindings['GetCursorPos'],
      FindWindowW: user32.func(
        'void * __stdcall FindWindowW(str16 lpClassName, str16 lpWindowName)'
      ) as Win32Bindings['FindWindowW'],
      FindWindowExW: user32.func(
        'void * __stdcall FindWindowExW(void *parent, void *after, str16 className, str16 title)'
      ) as Win32Bindings['FindWindowExW'],
      GetClientRect: user32.func(
        'int32 __stdcall GetClientRect(void *hWnd, _Out_ WIN32_RECT *lpRect)'
      ) as Win32Bindings['GetClientRect'],
      ClientToScreen: user32.func(
        'int32 __stdcall ClientToScreen(void *hWnd, _Inout_ WIN32_POINT *lpPoint)'
      ) as Win32Bindings['ClientToScreen'],
      IsIconic: user32.func('int32 __stdcall IsIconic(void *hWnd)') as Win32Bindings['IsIconic'],
      IsWindowVisible: user32.func(
        'int32 __stdcall IsWindowVisible(void *hWnd)'
      ) as Win32Bindings['IsWindowVisible'],
      GetForegroundWindow: user32.func(
        'void * __stdcall GetForegroundWindow()'
      ) as Win32Bindings['GetForegroundWindow'],
      GetWindowThreadProcessId: user32.func(
        'uint32 __stdcall GetWindowThreadProcessId(void *hWnd, _Out_ uint32 *lpdwProcessId)'
      ) as Win32Bindings['GetWindowThreadProcessId'],
      CreateToolhelp32Snapshot: kernel32.func(
        'void * __stdcall CreateToolhelp32Snapshot(uint32 dwFlags, uint32 th32ProcessID)'
      ) as Win32Bindings['CreateToolhelp32Snapshot'],
      Process32FirstW: kernel32.func(
        'int32 __stdcall Process32FirstW(void *hSnapshot, _Inout_ HEXBUDDY_PROCESSENTRY32W *lppe)'
      ) as Win32Bindings['Process32FirstW'],
      Process32NextW: kernel32.func(
        'int32 __stdcall Process32NextW(void *hSnapshot, _Inout_ HEXBUDDY_PROCESSENTRY32W *lppe)'
      ) as Win32Bindings['Process32NextW'],
      SetWindowPos: user32.func(
        'int32 __stdcall SetWindowPos(void *hWnd, intptr hWndInsertAfter, int32 X, int32 Y, int32 cx, int32 cy, uint32 uFlags)'
      ) as Win32Bindings['SetWindowPos'],
      GetCurrentProcess: kernel32.func(
        'void * __stdcall GetCurrentProcess()'
      ) as Win32Bindings['GetCurrentProcess'],
      OpenProcess: kernel32.func(
        'void * __stdcall OpenProcess(uint32 dwDesiredAccess, int32 bInheritHandle, uint32 dwProcessId)'
      ) as Win32Bindings['OpenProcess'],
      CloseHandle: kernel32.func(
        'int32 __stdcall CloseHandle(void *hObject)'
      ) as Win32Bindings['CloseHandle'],
      QueryFullProcessImageNameW: kernel32.func(
        'int32 __stdcall QueryFullProcessImageNameW(void *hProcess, uint32 dwFlags, void *lpExeName, _Inout_ uint32 *lpdwSize)'
      ) as Win32Bindings['QueryFullProcessImageNameW'],
      QueryUnbiasedInterruptTime: (() => {
        try {
          return kernel32.func(
            'int32 __stdcall QueryUnbiasedInterruptTime(void *UnbiasedTime)'
          ) as Win32Bindings['QueryUnbiasedInterruptTime']
        } catch {
          return undefined
        }
      })(),
      OpenProcessToken: advapi32.func(
        'int32 __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)'
      ) as Win32Bindings['OpenProcessToken'],
      GetTokenInformation: advapi32.func(
        'int32 __stdcall GetTokenInformation(void *TokenHandle, int32 TokenInformationClass, void *TokenInformation, uint32 TokenInformationLength, _Out_ uint32 *ReturnLength)'
      ) as Win32Bindings['GetTokenInformation']
    }
    return win32
  } catch (err) {
    win32InitFailed = true
    win32InitError ??= formatSanitizedWin32Error('win32-init', err)
    logDiag('WIN32', `koffi Win32 init failed: ${win32InitError}`)
    return null
  }
}

export function queryUnbiasedInterruptTimeMsWithApi(
  api: Pick<Win32Bindings, 'QueryUnbiasedInterruptTime'> | null
): number | null {
  if (!api || typeof api.QueryUnbiasedInterruptTime !== 'function') return null
  try {
    const out = Buffer.alloc(8)
    if (api.QueryUnbiasedInterruptTime(out) === 0) return null
    const ms = Number(out.readBigUInt64LE(0) / 10_000n)
    return Number.isFinite(ms) && ms >= 0 ? ms : null
  } catch {
    return null
  }
}

/**
 * Windows awake-only monotonic uptime in ms (excludes sleep, hibernate, and Windows Fast Startup
 * hybrid-shutdown time, unlike `os.uptime()` / `GetTickCount64()`).
 */
export function queryUnbiasedInterruptTimeMs(): number | null {
  if (process.platform !== 'win32') return null
  return queryUnbiasedInterruptTimeMsWithApi(getWin32())
}

export function enumerateProcessEntries(): Win32ProcessInfo[] {
  const api = getWin32()
  if (!api || !koffiMod || !processEntryType) return []
  return enumerateProcessEntriesWithApi(api, koffiMod.sizeof(processEntryType), hwndAddr)
}

export function enumerateProcessEntriesWithApi(
  api: Pick<
    Win32Bindings,
    'CreateToolhelp32Snapshot' | 'Process32FirstW' | 'Process32NextW' | 'CloseHandle'
  >,
  processEntrySize: number,
  addressOf: (handle: unknown) => bigint
): Win32ProcessInfo[] {
  if (!Number.isSafeInteger(processEntrySize) || processEntrySize <= 0) return []

  let snapshot: unknown = null
  let validSnapshot = false
  try {
    snapshot = api.CreateToolhelp32Snapshot(0x00000002, 0)
    const snapshotAddress = addressOf(snapshot)
    if (
      snapshotAddress <= 0n ||
      snapshotAddress === 0xffff_ffffn ||
      snapshotAddress === 0xffff_ffff_ffff_ffffn
    )
      return []
    validSnapshot = true

    const entry: Win32ProcessEntry = {
      dwSize: processEntrySize,
      cntUsage: 0,
      th32ProcessID: 0,
      th32DefaultHeapID: 0n,
      th32ModuleID: 0,
      cntThreads: 0,
      th32ParentProcessID: 0,
      pcPriClassBase: 0,
      dwFlags: 0,
      szExeFile: new Uint16Array(260)
    }
    const processes: Win32ProcessInfo[] = []
    if (api.Process32FirstW(snapshot, entry) === 0) return processes

    for (let index = 0; index < 32_768; index++) {
      if (Number.isSafeInteger(entry.th32ProcessID) && entry.th32ProcessID > 0) {
        const end = entry.szExeFile.indexOf(0)
        const length = end === -1 ? entry.szExeFile.length : end
        if (length > 0) {
          processes.push({
            pid: entry.th32ProcessID,
            exeName: String.fromCharCode(...entry.szExeFile.subarray(0, length))
          })
        }
      }
      if (api.Process32NextW(snapshot, entry) === 0) break
    }
    return processes
  } catch {
    return []
  } finally {
    if (validSnapshot) {
      try {
        api.CloseHandle(snapshot)
      } catch {}
    }
  }
}

export function hwndAddr(hWnd: unknown): bigint {
  if (!hWnd || !koffiMod) return 0n
  try {
    return koffiMod.address(hWnd)
  } catch {
    return 0n
  }
}

export function queryExePathByPid(api: Win32Bindings, pid: number): string {
  if (pid <= 0) return ''
  let hProc: unknown = null
  try {
    hProc = api.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
    if (hwndAddr(hProc) === 0n) return ''
    const buf = Buffer.alloc(2048)
    const chars: [number] = [1024]
    if (api.QueryFullProcessImageNameW(hProc, 0, buf, chars) !== 0 && chars[0] > 0) {
      return buf.toString('utf16le', 0, Math.min(buf.length, chars[0] * 2))
    }
    return ''
  } catch {
    return ''
  } finally {
    if (hwndAddr(hProc) !== 0n) {
      try {
        api.CloseHandle(hProc)
      } catch {
        // ignore
      }
    }
  }
}
