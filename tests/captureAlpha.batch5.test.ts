import { afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ endian: 'LE' }))
vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  endianness: () => mocks.endian
}))
vi.mock('electron', () => ({ desktopCapturer: {}, screen: {} }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
import { forceOpaqueBgraAlpha } from '../src/main/ocr/win32ScreenCapture'
afterEach(() => {
  mocks.endian = 'LE'
})
describe('Batch 5B opaque GDI alpha', () => {
  it.each(['LE', 'BE'])('preserves every RGB byte and fills alpha on %s', (endian) => {
    mocks.endian = endian
    const pixels = Buffer.alloc(8)
    pixels.set([1, 2, 3, 0, 254, 253, 252, 127])
    forceOpaqueBgraAlpha(pixels)
    expect([...pixels]).toEqual([1, 2, 3, 255, 254, 253, 252, 255])
  })
  it('supports unaligned views and incomplete trailing pixels with the byte fallback', () => {
    const backing = Buffer.alloc(12, 77),
      pixels = backing.subarray(1, 10)
    pixels.set([1, 2, 3, 0, 4, 5, 6, 0, 88])
    forceOpaqueBgraAlpha(pixels)
    expect([...pixels]).toEqual([1, 2, 3, 255, 4, 5, 6, 255, 88])
    expect(backing[0]).toBe(77)
    expect(backing[10]).toBe(77)
  })
})
