import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'
import { openVoiceBubbleWindow } from '../src/voice-bubble-window.ts'
import type { VoiceBubbleWindow } from '../src/voice-bubble-window.ts'
import type { VoiceBubbleFrame } from '../src/voice-bubble-api.ts'

const native = vi.hoisted(() => ({
  create: vi.fn<(options: BrowserWindowConstructorOptions) => object>(),
  cursor: vi.fn<() => { x: number; y: number }>(),
  displayAt: vi.fn<(point: { x: number; y: number }) => { workArea: { x: number; y: number; width: number; height: number } }>(),
  loadFile: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { getAppPath: () => 'D:/fixture/app' },
  BrowserWindow: function (options: BrowserWindowConstructorOptions) { return native.create(options) },
  screen: {
    getCursorScreenPoint: () => native.cursor(),
    getDisplayNearestPoint: (point: { x: number; y: number }) => native.displayAt(point),
  },
}))

afterEach(() => { vi.clearAllMocks() })

function windowFixture() {
  return {
    setAlwaysOnTop: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    setMenu: vi.fn(),
    setBounds: vi.fn(),
    showInactive: vi.fn(),
    hide: vi.fn(),
    moveTop: vi.fn(),
    destroy: vi.fn(),
    isFullScreen: vi.fn((): boolean => false),
    setFullScreen: vi.fn(),
    isDestroyed: vi.fn((): boolean => false),
    webContents: { send: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn() },
  }
}

function bubble(...frames: VoiceBubbleFrame[]): {
  controller: VoiceBubbleWindow
  window: ReturnType<typeof windowFixture>
  options: BrowserWindowConstructorOptions
} {
  const window = windowFixture()
  native.create.mockReturnValueOnce(window)
  native.cursor.mockReturnValue({ x: 100, y: 100 })
  native.displayAt.mockReturnValue({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })
  const controller = openVoiceBubbleWindow({
    createWindow: options => native.create(options) as unknown as BrowserWindow,
    cursorPoint: () => native.cursor(),
    displayAt: point => native.displayAt(point),
    loadFile: (target, path) => { native.loadFile(target, path) },
  })
  for (const frame of frames) controller.update(frame)
  const options = native.create.mock.calls[0]![0] as BrowserWindowConstructorOptions
  return { controller, window, options }
}

const LISTENING: VoiceBubbleFrame = {
  phase: 'listening', seq: 0, mode: 'typing', interim: '你好', finalText: '', sourceText: '',
  position: 'bottom-right', permissionDenied: false,
}
const SETTLED: VoiceBubbleFrame = { ...LISTENING, phase: 'finished', interim: '', finalText: '你好。' }
const NEXT_SESSION: VoiceBubbleFrame = {
  phase: 'connecting', seq: 0, mode: 'translation', interim: '', finalText: '', sourceText: '',
  position: 'bottom-right', permissionDenied: false,
}

it('creates a transparent click-through non-focusable overlay pinned above nothing until shown', () => {
  const { window, options } = bubble()
  expect(options).toMatchObject({
    show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, hasShadow: false,
    fullscreenable: false,
  })
  expect(options.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false })
  // The all-Spaces collection behavior is set once on the hidden window and
  // never toggled again: per-show calls re-evaluate Space membership and can
  // surface a transient black desktop while a fullscreen app owns the Space.
  expect(window.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(1)
  expect(window.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  })
  expect(window.setAlwaysOnTop).not.toHaveBeenCalled()
  expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: false })
  expect(native.loadFile).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/renderer[\\/]voice-bubble\.html$/u))
})

it('shows across the cursor display on the first real frame and forwards every frame', () => {
  const { window } = bubble(LISTENING)
  expect(window.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1920, height: 1040 })
  expect(window.showInactive).toHaveBeenCalledOnce()
  expect(window.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
  expect(window.webContents.send).toHaveBeenCalledWith('dsh-voice-bubble:frame', LISTENING)
})

it('keeps one placement per session and re-places on the next session start', () => {
  const { controller, window } = bubble(LISTENING, SETTLED)
  expect(window.setBounds).toHaveBeenCalledTimes(1)
  expect(window.moveTop).toHaveBeenCalledOnce()
  controller.update(SETTLED)
  expect(window.setBounds).toHaveBeenCalledTimes(1)
  native.cursor.mockReturnValue({ x: 3000, y: 400 })
  native.displayAt.mockReturnValue({ workArea: { x: 1920, y: 0, width: 1280, height: 720 } })
  controller.update(NEXT_SESSION)
  expect(window.setBounds).toHaveBeenCalledTimes(2)
  expect(window.setBounds).toHaveBeenLastCalledWith({ x: 1920, y: 0, width: 1280, height: 720 })
  expect(window.showInactive).toHaveBeenCalledOnce()
  // Each session start re-asserts the top of the TOPMOST band, so a window
  // z-promoted in between cannot keep the bubble covered.
  expect(window.moveTop).toHaveBeenCalledTimes(2)
})

it('leaves a stray fullscreen adoption before placing so the bubble stays on the user Space', () => {
  // The WindowServer can adopt the full-frame overlay into a native
  // fullscreen Space; without the heal every later show lands there (black,
  // transparent) and the bubble looks permanently dead.
  const window = windowFixture()
  window.isFullScreen.mockReturnValue(true)
  native.create.mockReturnValueOnce(window)
  native.cursor.mockReturnValue({ x: 100, y: 100 })
  native.displayAt.mockReturnValue({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })
  const controller = openVoiceBubbleWindow({
    createWindow: options => native.create(options) as unknown as BrowserWindow,
    cursorPoint: () => native.cursor(),
    displayAt: point => native.displayAt(point),
    loadFile: (target, path) => { native.loadFile(target, path) },
  })
  controller.update(LISTENING)
  expect(window.setFullScreen).toHaveBeenCalledWith(false)
  expect(window.showInactive).toHaveBeenCalledOnce()
  expect(window.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1920, height: 1040 })
})

it('update after close is a no-op', () => {
  const { controller, window } = bubble()
  controller.close()
  expect(window.destroy).toHaveBeenCalledOnce()
  window.isDestroyed.mockReturnValue(true)
  expect(() => controller.update(LISTENING)).not.toThrow()
  expect(window.webContents.send).not.toHaveBeenCalled()
})

describe('settle hide on macOS', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'darwin' }) })
  afterEach(() => { if (platform !== undefined) Object.defineProperty(process, 'platform', platform) })

  it('hides after the settled frame outlives the page hold and re-shows for the next session', () => {
    vi.useFakeTimers()
    try {
      const { controller, window } = bubble(LISTENING, SETTLED)
      // The page holds the finished text 1200 ms plus its fade; the window hides at 1700.
      vi.advanceTimersByTime(1700)
      expect(window.setAlwaysOnTop).toHaveBeenLastCalledWith(false)
      expect(window.hide).toHaveBeenCalledOnce()
      controller.update(NEXT_SESSION)
      expect(window.showInactive).toHaveBeenCalledTimes(2)
      expect(window.moveTop).toHaveBeenCalledTimes(2)
      // The collection behavior is never toggled across the hide/re-show
      // cycle: exactly the one creation-time call for the whole lifetime.
      expect(window.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the window shown when a live frame lands inside the settle linger', () => {
    vi.useFakeTimers()
    try {
      const { controller, window } = bubble(LISTENING, SETTLED)
      vi.advanceTimersByTime(1600)
      controller.update(NEXT_SESSION)
      vi.advanceTimersByTime(2000)
      expect(window.hide).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('holds a notice for its notice window even though the frame is finished', () => {
    vi.useFakeTimers()
    try {
      const { window } = bubble({ ...SETTLED, notice: '权限已开启，正在重连鼠标（约 20 秒）…' })
      vi.advanceTimersByTime(1700)
      expect(window.hide).not.toHaveBeenCalled()
      vi.advanceTimersByTime(30500 - 1700)
      expect(window.hide).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('settle hide stays off on Windows', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'win32' }) })
  afterEach(() => { if (platform !== undefined) Object.defineProperty(process, 'platform', platform) })

  it('never hides after settled frames, so the compositor keeps repainting interim text', () => {
    vi.useFakeTimers()
    try {
      const { controller, window } = bubble(LISTENING, SETTLED)
      vi.advanceTimersByTime(30_000)
      expect(window.hide).not.toHaveBeenCalled()
      expect(window.setVisibleOnAllWorkspaces).not.toHaveBeenCalledWith(false, expect.anything())
      // The next session still re-places and keeps forwarding frames — the
      // regression this locks out froze rendering after the first paint.
      controller.update(NEXT_SESSION)
      expect(window.moveTop).toHaveBeenCalledTimes(2)
      expect(window.webContents.send).toHaveBeenLastCalledWith('dsh-voice-bubble:frame', NEXT_SESSION)
    } finally {
      vi.useRealTimers()
    }
  })
})
