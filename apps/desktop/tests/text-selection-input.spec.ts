import { afterEach, expect, it, vi } from 'vitest'
import { captureSelectedText } from '../src/text-selection/capture.ts'
import { loadMacInputApi } from '../src/text-selection/mac-input-api.ts'
import { loadWinInputApi, VK } from '../src/text-selection/win-input-api.ts'

vi.mock('electron', () => ({ app: { isPackaged: false }, clipboard: {}, ClipboardItem: vi.fn() }))

afterEach(() => {
  vi.doUnmock('koffi')
  vi.unstubAllGlobals()
})

function mockNative(symbols: Record<string, unknown>): void {
  const type = (value: unknown): unknown => value
  const func = (declaration: string): unknown => {
    const symbol = declaration.split('(')[0]!.split(' ').at(-1)!.replace('*', '')
    return symbols[symbol] ?? vi.fn()
  }
  vi.doMock('koffi', () => ({ default: {
    load: () => ({ func }), struct: type, pointer: type, inout: type, sizeof: () => 24,
  } }))
}

it('uses the frontmost bundle identifier before the localized application name', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  let bundle: string | null = 'com.apple.finder'
  mockNative({
    sel_registerName: (name: string) => name,
    objc_msgSend: (receiver: string, selector: string) => {
      if (selector === 'UTF8String') return receiver
      if (selector === 'bundleIdentifier') return bundle
      if (selector === 'localizedName') return '访达'
      return selector
    },
  })
  const api = await loadMacInputApi()
  expect(api.foregroundClassName()).toBe('com.apple.finder')
  bundle = null
  expect(api.foregroundClassName()).toBe('访达')
})

it.each([
  { held: 'neither', physicalCommand: undefined },
  { held: 'left', physicalCommand: 0x37 },
  { held: 'right', physicalCommand: 0x36 },
])('separates simulated copy with $held Command key held during the read', async ({ physicalCommand }) => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  let sequence = 10
  let injected = false
  const events: { down: boolean; flags: number; tap: number }[] = []
  const release = vi.fn()
  mockNative({
    sel_registerName: (name: string) => name,
    objc_msgSend: (_receiver: string, selector: string) => selector === 'changeCount' ? sequence : null,
    CGEventSourceKeyState: (state: number, key: number) =>
      injected && (key === physicalCommand || (state === 0 && (key === 0x37 || key === 0x08))),
    CGEventCreateKeyboardEvent: (_source: null, key: number, down: boolean) => key === 0x08 ? { down } : null,
    CGEventSetFlags: (event: { flags: number }, flags: number) => { event.flags = flags },
    CGEventPost: (tap: number, event: { down: boolean; flags: number }) => {
      events.push({ ...event, tap })
      injected = true
    },
    CFRelease: release,
  })
  const api = await loadMacInputApi()
  const writeText = vi.fn()
  const selection = await captureSelectedText({
    api, interrupted: () => api.isKeyDown(VK.lwin) || api.isKeyDown(VK.rwin),
    readText: async () => injected ? 'selection' : 'backup',
    readClipboard: async () => [], clipboardHasImage: () => false, writeText,
    wait: async () => { sequence++ },
  })
  if (physicalCommand === undefined) {
    expect(selection).toEqual({ original: 'selection', truncated: false })
    expect(writeText).toHaveBeenCalledWith('backup')
  } else {
    expect(selection).toBeNull()
    expect(writeText).not.toHaveBeenCalled()
  }
  expect(api.isKeyDown(0x43)).toBe(false)
  expect(events).toEqual([{ down: true, flags: 1 << 20, tap: 1 }, { down: false, flags: 0, tap: 1 }])
  expect(release).toHaveBeenCalledTimes(2)
})

it('releases the prepared key down without posting it if macOS cannot create the key up', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  const down = {}
  const post = vi.fn()
  const release = vi.fn()
  mockNative({
    CGEventCreateKeyboardEvent: vi.fn().mockReturnValueOnce(down).mockReturnValueOnce(null),
    CGEventPost: post, CFRelease: release,
  })
  const api = await loadMacInputApi()
  expect(api.sendCopyShortcut()).toBe(false)
  expect(post).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledExactlyOnceWith(down)
})

it.each([
  ['Qt51514QWindowIcon', 'MMUIRenderSubWindowHW', 'wechat'],
  ['XLMAIN', 'XLMAIN', 'wps'],
])('requires the matching %s child and rechecks the original physical point', async (root, child, app) => {
  const findChild = vi.fn(() => 0)
  const hit = vi.fn(() => 2)
  const owner = vi.fn(() => 1)
  const sample = vi.fn((cursor: object) => {
    Object.assign(cursor, { handle: 42, flags: 1, position: { x: -120, y: 900 } })
    return 1
  })
  mockNative({
    GetForegroundWindow: () => 1, FindWindowExW: findChild, GetAncestor: owner, WindowFromPoint: hit,
    GetCursorInfo: sample, LoadCursorW: (_instance: number, id: number) => id === 32513 ? 42 : 0,
    GetClassNameW: (_hwnd: number, buffer: Buffer) => buffer.write('control', 'utf16le') / 2,
  })
  const api = await loadWinInputApi()
  const press = (name: string) => api.selectionPointer?.(name, { x: 0, y: 0 }, true)
  expect(press('Other')).toBeNull()
  expect(findChild).not.toHaveBeenCalled()
  expect(press(root)).toBeNull()
  expect(findChild).toHaveBeenCalledWith(1, 0, child, null)
  expect(sample).not.toHaveBeenCalled()
  findChild.mockReturnValue(3)
  const target = press(root)
  expect(target).toMatchObject({ app, rootWindow: 1, control: 'control', textCursor: true })
  expect(target?.isCurrent()).toBe(true)
  expect(hit).toHaveBeenLastCalledWith({ x: -120, y: 900 })
  expect(sample).toHaveBeenCalledOnce()
  hit.mockReturnValueOnce(4)
  expect(target?.isCurrent()).toBe(false)
  owner.mockReturnValue(5)
  expect(target?.isCurrent()).toBe(false)
  expect(press(root)?.control).toBeNull()
  sample.mockReturnValueOnce(0)
  expect(press(root)?.control).toBeNull()
})
