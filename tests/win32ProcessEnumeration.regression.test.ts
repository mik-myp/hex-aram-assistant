import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enumerateProcessEntriesWithApi } from '../src/main/game/win32Native'
import type { Win32Bindings, Win32ProcessEntry } from '../src/main/game/win32Native'

const api = { snapshot: vi.fn(), first: vi.fn(), next: vi.fn(), close: vi.fn() }

afterEach(() => {
  vi.restoreAllMocks()
})

beforeEach(() => vi.clearAllMocks())

describe('read-only Win32 League process enumeration', () => {
  it.each([0n, -1n, 0xffff_ffffn, 0xffff_ffff_ffff_ffffn])(
    'does not iterate or close invalid snapshot %s',
    (invalid) => {
      const nativeApi = {
        CreateToolhelp32Snapshot: () => invalid,
        Process32FirstW: api.first,
        Process32NextW: api.next,
        CloseHandle: api.close
      }

      expect(
        enumerateProcessEntriesWithApi(nativeApi, 568, (handle) =>
          typeof handle === 'bigint' ? handle : 0n
        )
      ).toEqual([])
      expect(api.first).not.toHaveBeenCalled()
      expect(api.close).not.toHaveBeenCalled()
    }
  )

  it('enumerates the process snapshot, decodes UTF-16 executable names and closes the snapshot', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const entries = [
      { th32ProcessID: 201, szExeFile: 'LeagueClientUx.exe' },
      { th32ProcessID: 202, szExeFile: 'RiotClientUx.exe' }
    ]
    let index = -1
    const fillEntry = (entry: Win32ProcessEntry, value: (typeof entries)[number]): void => {
      entry.th32ProcessID = value.th32ProcessID
      for (let character = 0; character < value.szExeFile.length; character++) {
        entry.szExeFile[character] = value.szExeFile.charCodeAt(character)
      }
      entry.szExeFile[value.szExeFile.length] = 0
    }
    api.snapshot.mockReturnValue(55n)
    api.first.mockImplementation((_snapshot: unknown, entry: Win32ProcessEntry) => {
      index = 0
      fillEntry(entry, entries[index])
      return 1
    })
    api.next.mockImplementation((_snapshot: unknown, entry: Win32ProcessEntry) => {
      index++
      if (!entries[index]) return 0
      fillEntry(entry, entries[index])
      return 1
    })
    api.close.mockReturnValue(1)

    const nativeApi = {
      CreateToolhelp32Snapshot: api.snapshot,
      Process32FirstW: api.first,
      Process32NextW: api.next,
      CloseHandle: api.close
    } as unknown as Pick<
      Win32Bindings,
      'CreateToolhelp32Snapshot' | 'Process32FirstW' | 'Process32NextW' | 'CloseHandle'
    >

    const result = enumerateProcessEntriesWithApi(nativeApi, 568, (handle) =>
      handle === null ? 0n : 55n
    )

    expect(api.snapshot).toHaveBeenCalledWith(0x00000002, 0)
    expect(api.first.mock.calls[0][1]).toMatchObject({ dwSize: 568 })
    expect(result).toEqual([
      { pid: 201, exeName: 'LeagueClientUx.exe' },
      { pid: 202, exeName: 'RiotClientUx.exe' }
    ])
    expect(api.close).toHaveBeenCalledWith(55n)
  })

  it('closes the snapshot if process iteration throws', () => {
    const nativeApi = {
      CreateToolhelp32Snapshot: () => 56n,
      Process32FirstW: () => {
        throw new Error('transient')
      },
      Process32NextW: vi.fn(),
      CloseHandle: api.close
    } as unknown as Pick<
      Win32Bindings,
      'CreateToolhelp32Snapshot' | 'Process32FirstW' | 'Process32NextW' | 'CloseHandle'
    >

    expect(
      enumerateProcessEntriesWithApi(nativeApi, 568, (handle) => (handle === null ? 0n : 56n))
    ).toEqual([])
    expect(api.close).toHaveBeenCalledWith(56n)
  })

  it('rejects invalid process-entry layouts without opening a system snapshot', () => {
    const nativeApi = {
      CreateToolhelp32Snapshot: api.snapshot,
      Process32FirstW: api.first,
      Process32NextW: api.next,
      CloseHandle: api.close
    } as unknown as Pick<
      Win32Bindings,
      'CreateToolhelp32Snapshot' | 'Process32FirstW' | 'Process32NextW' | 'CloseHandle'
    >

    expect(enumerateProcessEntriesWithApi(nativeApi, 0, () => 0n)).toEqual([])
    expect(api.snapshot).not.toHaveBeenCalled()
  })
})
