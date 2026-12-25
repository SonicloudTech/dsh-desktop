/**
 * The voice-bubble overlay window: one transparent, click-through,
 * non-focusable, always-on-top window covering the cursor's display; the page
 * it loads renders the live voice-session bubble. The window must never take
 * focus and never take input — voice typing injects into whatever app holds
 * focus, and the overlay may not disturb it. Each press picks the cursor's
 * display and tracks its work area until the utterance settles. Unplugging
 * that display moves the bubble to the cursor's remaining display.
 *
 * The window shows only while a session or notice is rendering; on macOS it
 * also hides again once the page's settle hold elapses — a permanently shown
 * window would list in the macOS Dock window menu and absorb the Dock icon's
 * single click instead of restoring the minimized main window. Windows keeps
 * the window shown: a hide→show cycle on this transparent window can stop the
 * compositor repainting (2026-12-01 dev incident: the bubble froze on its
 * first frame and interim text never rendered), and nothing on Windows needs
 * the hide — `skipTaskbar` already keeps it out of the taskbar.
 * @module desktop/voice-bubble-window
 */

import { app, BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VOICE_BUBBLE_IPC, type VoiceBubbleFrame, type VoiceBubbleLocale } from './voice-bubble-api.ts'
import { voiceBubbleLabels } from './voice-bubble-locale.ts'

/** The overlay controller the polling loop drives. */
export interface VoiceBubbleWindow {
  /** Relabel visible prompts without moving or reopening the overlay. */
  setLocale(locale: VoiceBubbleLocale['id']): void
  /** Forward one frame to the page, (re)placing the window per session start. */
  update(frame: VoiceBubbleFrame): void
  /** Destroy the window; the polling loop stops separately. */
  close(): void
}

type BubbleDisplay = Pick<Electron.Display, 'id' | 'scaleFactor' | 'workArea'>

/** Structural screen probes the placement needs; Electron-shaped by default. */
export interface VoiceBubbleWindowDeps {
  /** Active client language at creation. */
  locale: VoiceBubbleLocale['id']
  /** BrowserWindow factory; defaults to the Electron constructor. */
  createWindow?: (options: Electron.BrowserWindowConstructorOptions) => Electron.BrowserWindow
  /** Cursor position probe; defaults to `screen.getCursorScreenPoint`. */
  cursorPoint?: () => { x: number; y: number }
  /** Display lookup; defaults to `screen.getDisplayNearestPoint`. */
  displayAt?: (point: { x: number; y: number }) => BubbleDisplay
  /** Display geometry and recovery diagnostics, excluding voice data. */
  log?: (line: string) => void
  /** Release the owner's cached handle when the native window closes. */
  onClosed?: () => void
  /** Page loader; defaults to `window.loadFile`. */
  loadFile?: (window: Electron.BrowserWindow, path: string) => void
}

/**
 * Settled-content linger before tracking stops and macOS hides the window.
 * This mirrors the page's own
 * hold (renderer/voice-bubble.js: HOLD_MS 1200, ERROR_HOLD_MS 1800,
 * NOTICE_BRIEF_HOLD_MS 4000, NOTICE_WINDOW_HOLD_MS 30000) plus the 250 ms
 * fade transition and margin, so the window never hides mid-fade. Change the
 * page constants and these together.
 */
const SETTLE_FINISHED_MS = 1200 + 500
const SETTLE_ERROR_MS = 1800 + 500
const SETTLE_NOTICE_BRIEF_MS = 4000 + 500
const SETTLE_NOTICE_WINDOW_MS = 30000 + 500

/** Coalesce monitor changes and allow the native window to finish a DPI transition. */
const DISPLAY_SETTLE_MS = 120

function matchesWorkArea(bounds: Electron.Rectangle, area: Electron.Rectangle): boolean {
  // Fractional scaling can round a window dimension by a DIP.
  return Math.abs(bounds.x - area.x) <= 1 && Math.abs(bounds.y - area.y) <= 1
    && Math.abs(bounds.width - area.width) <= 1 && Math.abs(bounds.height - area.height) <= 1
}

/**
 * Pick the linger for one settled frame; a notice takes precedence over the
 * phase, matching the page's render precedence.
 * @param frame - the terminal frame whose content is on its final display.
 * @returns milliseconds until the window hides.
 */
const settleLingerMs = (frame: VoiceBubbleFrame): number => {
  if (frame.noticeKey || frame.notice) {
    return frame.noticeHold === 'brief' ? SETTLE_NOTICE_BRIEF_MS : SETTLE_NOTICE_WINDOW_MS
  }
  return frame.phase === 'error' ? SETTLE_ERROR_MS : SETTLE_FINISHED_MS
}

/**
 * Open the overlay loading `renderer/voice-bubble.html`.
 * @param deps - window seams for tests; defaults resolve from `electron`.
 * @returns the overlay controller.
 */
export function openVoiceBubbleWindow(deps: VoiceBubbleWindowDeps): VoiceBubbleWindow {
  const createWindow = deps.createWindow ?? (options => new BrowserWindow(options))
  const cursorPoint = deps.cursorPoint ?? (() => screen.getCursorScreenPoint())
  const displayAt = deps.displayAt ?? ((point: { x: number; y: number }) => screen.getDisplayNearestPoint(point))
  const loadFile = deps.loadFile ?? ((window, path) => { void window.loadFile(path) })
  const window = createWindow({
    show: false,
    frame: false,
    // macOS NSPanel: won't appear in the Dock window list or Mission Control;
    // clicking never activates the app. Windows ignores this option.
    type: 'panel',
    transparent: true,
    focusable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    // macOS Spaces may adopt a borderless full-frame window that stays
    // fullscreenable into a native fullscreen Space of its own: transparent
    // windows render black there and every later show lands on that stray
    // Space, permanently hiding the bubble (2026-12-02 mac real-machine
    // report). The reference client's overlay sets the same flag.
    fullscreenable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    title: 'voice-bubble',
    webPreferences: {
      preload: fileURLToPath(new URL('./preload-voice-bubble.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })
  window.setIgnoreMouseEvents(true, { forward: false })
  window.setMenu(null)
  // The all-Spaces collection behavior is set once, on the still-hidden
  // window, and never toggled: calling setVisibleOnAllWorkspaces per show
  // cycle makes macOS re-evaluate the window's Space membership while a
  // fullscreen app owns the active Space, surfacing a transient empty (black)
  // desktop at each bubble appearance (2026-12-01 real-machine report). A
  // hidden window's collection behavior is inert, and showInactive on the
  // pre-flagged window joins the current Spaces without a membership change.
  // No-op on Windows.
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  // The frame channel is last-value: every frame updates the cache, and the
  // page receives the newest frame the moment it finishes loading — a frame
  // pushed before the page's listener exists is not lost, it replays.
  let lastFrame: VoiceBubbleFrame | undefined
  let locale = deps.locale
  const sendLocale = (): void => {
    window.webContents.send(VOICE_BUBBLE_IPC.locale, { id: locale, labels: voiceBubbleLabels[locale] })
  }
  window.webContents.on('did-finish-load', () => {
    if (window.isDestroyed()) return
    sendLocale()
    if (lastFrame !== undefined) window.webContents.send(VOICE_BUBBLE_IPC.frame, lastFrame)
  })
  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.warn(`voice-bubble: page load failed (${String(code)} ${description} ${url}); frames will not render`)
  })
  loadFile(window, join(app.getAppPath(), 'renderer', 'voice-bubble.html'))

  let target: BubbleDisplay | undefined
  let lastGeometry: string | undefined
  let displayTimer: ReturnType<typeof setTimeout> | undefined
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  const cancelDisplayCheck = (): void => {
    clearTimeout(displayTimer)
    displayTimer = undefined
  }
  const settle = (ms: number): void => {
    clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      cancelDisplayCheck()
      target = undefined
      lastFrame = undefined
      // Windows keeps its transparent window shown to preserve compositor updates.
      if (process.platform !== 'darwin' || window.isDestroyed()) return
      window.setAlwaysOnTop(false)
      window.hide()
    }, ms)
  }
  const place = (display: BubbleDisplay): void => {
    // A macOS overlay adopted into a full-screen Space must leave it first.
    if (window.isFullScreen()) window.setFullScreen(false)
    const { workArea, scaleFactor } = display
    window.setBounds(workArea)
    const visible = window.isVisible()
    if (!visible || !window.isAlwaysOnTop()) window.setAlwaysOnTop(true, 'screen-saver')
    if (!visible) window.showInactive()
    window.moveTop()
    const geometry = `scale=${scaleFactor} workArea=${JSON.stringify(workArea)}`
    if (geometry !== lastGeometry) deps.log?.(geometry)
    lastGeometry = geometry
    target = display
  }
  const checkDisplay = (canRetry: boolean): void => {
    displayTimer = undefined
    if (!target || window.isDestroyed()) return
    try {
      // Keep the original monitor for the entire utterance unless it was unplugged.
      const id = target.id
      const display = screen.getAllDisplays().find(item => item.id === id) ?? displayAt(cursorPoint())
      const bounds = window.getBounds()
      const visible = window.isVisible()
      const top = window.isAlwaysOnTop()
      if (display.id === id && display.scaleFactor === target.scaleFactor
        && matchesWorkArea(bounds, display.workArea) && visible && top) return
      deps.log?.(`adjusting bounds=${JSON.stringify(bounds)} visible=${visible} top=${top}`)
      place(display)
    } catch (error) {
      const kind = error instanceof Error ? error.constructor.name : typeof error
      deps.log?.(`display adjustment failed (${kind}) retry=${canRetry}`)
    }
    // A monitor can disappear partway through a DPI transition. Recheck once,
    // even when there is no new recognition text to trigger another update.
    if (canRetry) displayTimer = setTimeout(() => { checkDisplay(false) }, DISPLAY_SETTLE_MS)
  }
  const scheduleDisplayCheck = (): void => {
    if (!target) return
    cancelDisplayCheck()
    displayTimer = setTimeout(() => { checkDisplay(true) }, DISPLAY_SETTLE_MS)
  }
  screen.on('display-metrics-changed', scheduleDisplayCheck)
  screen.on('display-added', scheduleDisplayCheck)
  screen.on('display-removed', scheduleDisplayCheck)
  if (process.platform === 'win32') window.on('hide', scheduleDisplayCheck)
  window.once('closed', () => {
    clearTimeout(settleTimer)
    cancelDisplayCheck()
    screen.off('display-metrics-changed', scheduleDisplayCheck)
    screen.off('display-added', scheduleDisplayCheck)
    screen.off('display-removed', scheduleDisplayCheck)
    deps.onClosed?.()
  })

  return {
    setLocale(next) {
      if (locale === next || window.isDestroyed()) return
      locale = next
      sendLocale()
    },
    update(frame) {
      if (window.isDestroyed()) return
      const live = frame.phase === 'connecting' || frame.phase === 'listening'
      const wasSettled = lastFrame?.phase === 'finished' || lastFrame?.phase === 'error'
      // A fast press can skip the connecting phase between two probes.
      if (!target || frame.seq !== lastFrame?.seq || (live && wasSettled)) {
        place(displayAt(cursorPoint()))
        scheduleDisplayCheck()
      }
      window.webContents.send(VOICE_BUBBLE_IPC.frame, frame)
      lastFrame = frame
      if (live) clearTimeout(settleTimer)
      else settle(settleLingerMs(frame))
    },
    close() {
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
