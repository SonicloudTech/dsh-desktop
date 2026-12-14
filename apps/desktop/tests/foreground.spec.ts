/** Foreground acquisition: window-thread attach path, fallbacks, and platform branch. */
import { describe, expect, it, vi } from 'vitest'
import { bringToFront } from '../src/foreground.ts'
import type { ForegroundApi } from '../src/foreground.ts'

const HWND = 0x0807060504030201n

const window = (destroyed = false): {
  isDestroyed: () => boolean
  getNativeWindowHandle: () => Buffer
  focus: () => void
  show: () => void
} => ({
  isDestroyed: () => destroyed,
  getNativeWindowHandle: () => {
    const bytes = Buffer.alloc(8)
    bytes.writeBigUInt64LE(HWND)
    return bytes
  },
  focus: vi.fn(),
  show: vi.fn(),
})

/** The threads of one pass: the foreground window's first, our window's second. */
function threadsOf(foreground: number, own: number): ForegroundApi['getWindowThreadProcessId'] {
  let first = true
  return () => {
    const thread = first ? foreground : own
    first = false
    return thread
  }
}

describe('bringToFront', () => {
  it('attaches the window thread to the foreground thread and always detaches', async () => {
    const attach: string[] = []
    const passed: bigint[] = []
    const api = Promise.resolve({
      getForegroundWindow: () => ({}),
      getWindowThreadProcessId: threadsOf(77, 9),
      attachThreadInput: (foreground: number, own: number, on: number) => {
        attach.push(`${String(on)} ${String(foreground)}->${String(own)}`)
        return 1
      },
      setForegroundWindow: (target: object) => { passed.push(target as unknown as bigint); return 1 },
      flashWindow: () => 0,
    } as ForegroundApi)
    await expect(bringToFront(window() as never, api)).resolves.toBe(true)
    expect(attach).toEqual(['1 77->9', '0 77->9'])
    // The HWND arrives decoded from the buffer, never as a Buffer address.
    expect(passed).toEqual([HWND])
  })

  it('flashes the taskbar and resolves false when the foreground is unreachable', async () => {
    const flashed: bigint[] = []
    const api = Promise.resolve({
      getForegroundWindow: () => ({}),
      getWindowThreadProcessId: threadsOf(77, 9),
      attachThreadInput: () => 0,
      setForegroundWindow: () => 0,
      flashWindow: (target: object, invert: number) => { flashed.push(target as unknown as bigint, BigInt(invert)); return 0 },
    } as ForegroundApi)
    await expect(bringToFront(window() as never, api)).resolves.toBe(false)
    expect(flashed).toEqual([HWND, 1n])
  })

  it('takes the plain focus path with no foreground window or a shared thread', async () => {
    for (const foreground of [0, 9]) {
      const focus = vi.fn()
      const target = { ...window(), focus }
      const api = Promise.resolve({
        getForegroundWindow: () => ({}),
        getWindowThreadProcessId: threadsOf(foreground, 9),
        attachThreadInput: () => { throw new Error('must not attach') },
        setForegroundWindow: () => 0,
        flashWindow: () => 0,
      } as ForegroundApi)
      await expect(bringToFront(target as never, api)).resolves.toBe(true)
      expect(focus).toHaveBeenCalledTimes(1)
    }
  })

  it('resolves false without throwing when the native load fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const api = Promise.reject(new Error('koffi unavailable'))
      await expect(bringToFront(window() as never, api)).resolves.toBe(false)
    } finally { warn.mockRestore() }
  })
})
