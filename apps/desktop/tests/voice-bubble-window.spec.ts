import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { BrowserWindowConstructorOptions, Display, Rectangle } from 'electron'
import { openVoiceBubbleWindow } from '../src/voice-bubble-window.ts'
import type { VoiceBubbleWindow } from '../src/voice-bubble-window.ts'
import { VOICE_BUBBLE_IPC, type VoiceBubbleFrame } from '../src/voice-bubble-api.ts'
import { voiceBubbleLabels } from '../src/voice-bubble-locale.ts'

type Monitor = Pick<Display, 'id' | 'workArea' | 'scaleFactor'>
const native = await vi.hoisted(async () => ({
  events: new (await import('node:events')).EventEmitter(),
  displays: vi.fn<() => Monitor[]>(),
  log: vi.fn<(line: string) => void>(),
  closed: vi.fn(),
  create: vi.fn<(options: BrowserWindowConstructorOptions) => object>(),
  cursor: vi.fn<() => { x: number; y: number }>(),
  displayAt: vi.fn<(point: { x: number; y: number }) => Monitor>(),
  loadFile: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { getAppPath: () => 'D:/fixture/app' },
  BrowserWindow: function (options: BrowserWindowConstructorOptions) { return native.create(options) },
  screen: Object.assign(native.events, {
    getAllDisplays: native.displays,
    getCursorScreenPoint: () => native.cursor(),
    getDisplayNearestPoint: (point: { x: number; y: number }) => native.displayAt(point),
  }),
}))

const controllers: VoiceBubbleWindow[] = []
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.close()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const primary = { id: 1, scaleFactor: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }
const secondary = { id: 2, scaleFactor: 1.5, workArea: { x: 1920, y: 0, width: 1280, height: 720 } }

function windowFixture() {
  const events = new EventEmitter()
  let bounds = primary.workArea
  let visible = false
  let top = false
  let destroyed = false
  return {
    on: events.on.bind(events),
    once: events.once.bind(events),
    isVisible: vi.fn(() => visible),
    isAlwaysOnTop: vi.fn(() => top),
    setAlwaysOnTop: vi.fn((value: boolean) => { top = value }),
    setVisibleOnAllWorkspaces: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    setMenu: vi.fn(),
    setBounds: vi.fn((next: Rectangle) => { bounds = next }),
    getBounds: vi.fn(() => bounds),
    showInactive: vi.fn(() => { visible = true }),
    hide: vi.fn(() => { visible = false; events.emit('hide') }),
    moveTop: vi.fn(),
    destroy: vi.fn(() => { destroyed = true; events.emit('closed') }),
    isFullScreen: vi.fn((): boolean => false),
    setFullScreen: vi.fn(),
    isDestroyed: vi.fn(() => destroyed),
    webContents: Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn() }),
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
  native.displayAt.mockReturnValue(primary)
  native.displays.mockReturnValue([primary, secondary])
  const controller = openVoiceBubbleWindow({
    locale: 'zh-CN',
    log: native.log,
    onClosed: native.closed,
    loadFile: (target, path) => { native.loadFile(target, path) },
  })
  controllers.push(controller)
  for (const frame of frames) controller.update(frame)
  const options = native.create.mock.calls[0]![0]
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
  native.displayAt.mockReturnValue(secondary)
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
  const { window, controller } = bubble()
  window.isFullScreen.mockReturnValue(true)
  controller.update(LISTENING)
  expect(window.setFullScreen).toHaveBeenCalledWith(false)
  expect(window.showInactive).toHaveBeenCalledOnce()
  expect(window.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1920, height: 1040 })
})

it('delivers the latest prompts before replaying a frame and switches without another placement', () => {
  const { controller, window } = bubble(NEXT_SESSION)
  controller.setLocale('en')
  const send = window.webContents.send
  send.mockClear()
  window.webContents.emit('did-finish-load')
  expect(send.mock.calls).toEqual([
    [VOICE_BUBBLE_IPC.locale, { id: 'en', labels: voiceBubbleLabels.en }],
    [VOICE_BUBBLE_IPC.frame, NEXT_SESSION],
  ])
  send.mockClear()
  controller.setLocale('zh-CN')
  controller.setLocale('zh-CN')
  expect(send).toHaveBeenCalledExactlyOnceWith(VOICE_BUBBLE_IPC.locale, { id: 'zh-CN', labels: voiceBubbleLabels['zh-CN'] })
  expect(window.setBounds).toHaveBeenCalledOnce()
  expect(window.showInactive).toHaveBeenCalledOnce()
})

it('update after close is a no-op', () => {
  const { controller, window } = bubble()
  controller.close()
  expect(window.destroy).toHaveBeenCalledOnce()
  window.isDestroyed.mockReturnValue(true)
  controller.setLocale('en')
  expect(() => { controller.update(LISTENING) }).not.toThrow()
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
      const { controller, window } = bubble({ ...SETTLED, noticeKey: 'reconnectingMouse' })
      vi.advanceTimersByTime(1700)
      controller.setLocale('en')
      expect(window.hide).not.toHaveBeenCalled()
      vi.advanceTimersByTime(30500 - 1700)
      expect(window.hide).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Windows voice bubble placement', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'win32' }) })
  afterEach(() => { if (platform !== undefined) Object.defineProperty(process, 'platform', platform) })

  it('repositions for a new press even when the poll skips connecting and the prior end', () => {
    vi.useFakeTimers()
    const { controller, window } = bubble({ ...LISTENING, seq: 1 })
    native.displayAt.mockReturnValue(secondary)
    controller.update({ ...LISTENING, seq: 2 })
    native.displayAt.mockReturnValue(primary)
    controller.update({ ...LISTENING, seq: 2, interim: 'new text' })
    vi.advanceTimersByTime(500)
    expect(window.setBounds).toHaveBeenCalledTimes(2)
    expect(window.getBounds()).toEqual(secondary.workArea)
    expect(window.showInactive).toHaveBeenCalledOnce()
    controller.update({ ...SETTLED, seq: 3, phase: 'error' })
    expect(window.getBounds()).toEqual(primary.workArea)
    expect(window.moveTop).toHaveBeenCalledTimes(3)
  })

  it.each([1.5, 1.75, 2])('adapts to a scale of %s on the original display without following the cursor', (scaleFactor) => {
    vi.useFakeTimers()
    const { window } = bubble(LISTENING)
    vi.advanceTimersByTime(500)
    const zoom = { ...primary, scaleFactor, workArea: {
      x: -1280, y: 20, width: Math.round(1920 / scaleFactor), height: Math.round(1080 / scaleFactor) - 48,
    } }
    native.displayAt.mockReturnValue(secondary)
    native.displays.mockReturnValue([zoom, secondary])
    native.events.emit('display-added')
    native.events.emit('display-metrics-changed')
    native.events.emit('display-metrics-changed')
    vi.advanceTimersByTime(500)
    expect(window.setBounds).toHaveBeenCalledTimes(2)
    expect(window.getBounds()).toEqual(zoom.workArea)
    expect(window.webContents.send).toHaveBeenCalledOnce()
    expect(window.showInactive).toHaveBeenCalledOnce()
    expect(native.log).toHaveBeenCalledWith(expect.stringContaining(`scale=${scaleFactor}`))
    expect(JSON.stringify(native.log.mock.calls)).not.toContain(LISTENING.interim)
  })

  it('keeps the original screen on addition and moves to the cursor screen on removal', () => {
    vi.useFakeTimers()
    const { window } = bubble(LISTENING)
    native.displayAt.mockReturnValue(secondary)
    native.events.emit('display-added')
    vi.advanceTimersByTime(500)
    expect(window.setBounds).toHaveBeenCalledOnce()
    native.displays.mockReturnValue([secondary])
    native.events.emit('display-removed')
    vi.advanceTimersByTime(500)
    expect(window.getBounds()).toEqual(secondary.workArea)
    expect(window.webContents.send).toHaveBeenCalledOnce()
  })

  it('corrects misplaced bounds and restores visibility and topmost status without resending text', () => {
    vi.useFakeTimers()
    const { window } = bubble(LISTENING)
    window.getBounds.mockReturnValueOnce({ x: 0, y: 0, width: 800, height: 600 })
    vi.advanceTimersByTime(500)
    expect(window.setBounds).toHaveBeenCalledTimes(2)
    window.setAlwaysOnTop(false)
    window.hide()
    vi.advanceTimersByTime(500)
    expect(window.showInactive).toHaveBeenCalledTimes(2)
    expect(window.isAlwaysOnTop()).toBe(true)
    expect(window.webContents.send).toHaveBeenCalledOnce()
  })

  it('leaves the idle window alone and detaches display listeners on native close', () => {
    vi.useFakeTimers()
    const { controller, window } = bubble(SETTLED)
    vi.advanceTimersByTime(2000)
    native.displays.mockReturnValue([secondary])
    native.displayAt.mockReturnValue(secondary)
    native.events.emit('display-metrics-changed')
    vi.advanceTimersByTime(500)
    expect(window.setBounds).toHaveBeenCalledOnce()
    controller.update(NEXT_SESSION)
    native.events.emit('display-removed')
    window.destroy()
    expect(native.closed).toHaveBeenCalledOnce()
    expect(native.events.eventNames()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('recovers after a transient display lookup error and bounds retries for a lasting failure', () => {
    vi.useFakeTimers()
    const { window } = bubble(LISTENING)
    const fail = (): never => { throw new Error(LISTENING.interim) }
    native.displays.mockImplementationOnce(fail).mockReturnValue([secondary])
    native.displayAt.mockReturnValue(secondary)
    native.events.emit('display-removed')
    vi.advanceTimersByTime(500)
    expect(window.getBounds()).toEqual(secondary.workArea)
    expect(window.webContents.send).toHaveBeenCalledOnce()
    native.displays.mockClear().mockImplementation(fail)
    native.events.emit('display-metrics-changed')
    vi.advanceTimersByTime(5000)
    expect(native.displays).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    expect(JSON.stringify(native.log.mock.calls)).not.toContain(LISTENING.interim)
  })

  it('accepts fractional scaling rounding and ignores hidden-window events after settling', () => {
    vi.useFakeTimers()
    const { window } = bubble(SETTLED)
    window.getBounds.mockReturnValue({ ...primary.workArea, height: primary.workArea.height - 1 })
    vi.advanceTimersByTime(2000)
    window.hide()
    vi.advanceTimersByTime(500)
    expect(window.showInactive).toHaveBeenCalledOnce()
    expect(window.setBounds).toHaveBeenCalledOnce()
  })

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
