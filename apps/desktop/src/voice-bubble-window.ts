/**
 * The voice-bubble overlay window: one transparent, click-through,
 * non-focusable, always-on-top window covering the cursor's display; the page
 * it loads renders the live voice-session bubble. The window must never take
 * focus and never take input — voice typing injects into whatever app holds
 * focus, and the overlay may not disturb it. Sizing follows the whole
 * work area so the page repositions its bubble purely in CSS.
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

import { app } from 'electron'
import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VOICE_BUBBLE_IPC, type VoiceBubbleFrame } from './voice-bubble-api.ts'

/** The overlay controller the polling loop drives. */
export interface VoiceBubbleWindow {
  /** Forward one frame to the page, (re)placing the window per session start. */
  update(frame: VoiceBubbleFrame): void
  /** Destroy the window; the polling loop stops separately. */
  close(): void
}

/** Structural screen probes the placement needs; Electron-shaped by default. */
export interface VoiceBubbleWindowDeps {
  /** BrowserWindow factory; defaults to the Electron constructor. */
  createWindow?: (options: Electron.BrowserWindowConstructorOptions) => Electron.BrowserWindow
  /** Cursor position probe; defaults to `screen.getCursorScreenPoint`. */
  cursorPoint?: () => { x: number; y: number }
  /** Display lookup; defaults to `screen.getDisplayNearestPoint`. */
  displayAt?: (point: { x: number; y: number }) => { workArea: Electron.Rectangle }
  /** Page loader; defaults to `window.loadFile`. */
  loadFile?: (window: Electron.BrowserWindow, path: string) => void
}

/**
 * Settled-content linger before the window hides, mirroring the page's own
 * hold (renderer/voice-bubble.js: HOLD_MS 1200, ERROR_HOLD_MS 1800,
 * NOTICE_BRIEF_HOLD_MS 4000, NOTICE_WINDOW_HOLD_MS 30000) plus the 250 ms
 * fade transition and margin, so the window never hides mid-fade. Change the
 * page constants and these together.
 */
const SETTLE_FINISHED_MS = 1200 + 500
const SETTLE_ERROR_MS = 1800 + 500
const SETTLE_NOTICE_BRIEF_MS = 4000 + 500
const SETTLE_NOTICE_WINDOW_MS = 30000 + 500

/**
 * Pick the linger for one settled frame; a notice takes precedence over the
 * phase, matching the page's render precedence.
 * @param frame - the terminal frame whose content is on its final display.
 * @returns milliseconds until the window hides.
 */
const settleLingerMs = (frame: VoiceBubbleFrame): number => {
  if (frame.notice !== undefined && frame.notice !== '') {
    return frame.noticeHold === 'brief' ? SETTLE_NOTICE_BRIEF_MS : SETTLE_NOTICE_WINDOW_MS
  }
  return frame.phase === 'error' ? SETTLE_ERROR_MS : SETTLE_FINISHED_MS
}

/**
 * Open the overlay loading `renderer/voice-bubble.html`.
 * @param deps - window seams for tests; defaults resolve from `electron`.
 * @returns the overlay controller.
 */
export function openVoiceBubbleWindow(deps: VoiceBubbleWindowDeps = {}): VoiceBubbleWindow {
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
  window.webContents.on('did-finish-load', () => {
    if (window.isDestroyed() || lastFrame === undefined) return
    window.webContents.send(VOICE_BUBBLE_IPC.frame, lastFrame)
  })
  window.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.warn(`voice-bubble: page load failed (${String(code)} ${description} ${url}); frames will not render`)
  })
  loadFile(window, join(app.getAppPath(), 'renderer', 'voice-bubble.html'))

  let shown = false
  let placedSession = false
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  // Windows freezes repaints on this transparent window across a hide→show
  // cycle; macOS needs the hide for the Dock and repaints fine on reshow.
  const hideAfterSettle = process.platform === 'darwin'
  const cancelSettleHide = (): void => {
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer)
      settleTimer = undefined
    }
  }
  const settleHide = (ms: number): void => {
    cancelSettleHide()
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      if (window.isDestroyed()) return
      // The collection behavior stays set for the window's whole lifetime (see
      // the creation-time comment); only the level unsets here — a
      // screen-saver-band window resisting orderOut is the unverified but
      // cheap half of the original defensive pair, and level changes do not
      // reassign Space membership.
      window.setAlwaysOnTop(false)
      window.hide()
      shown = false
      placedSession = false
    }, ms)
  }
  const place = (): void => {
    // Self-heal before placing: if the WindowServer ever adopted this overlay
    // into a native fullscreen Space despite `fullscreenable: false`, every
    // later show would land on that stray (black, transparent) Space. Leaving
    // fullscreen here keeps the next session visible on the user's Space.
    if (window.isFullScreen()) {
      window.setFullScreen(false)
      // setFullScreen is animated: the frame lands only after the transition,
      // so the bounds below repeat on the next session start's place().
    }
    const workArea = displayAt(cursorPoint()).workArea
    window.setBounds(workArea)
    if (!shown) {
      shown = true
      // The band applies only while shown (the hide sequence above unsets
      // it); the all-workspaces collection behavior was set once at creation
      // and never toggled, so showing joins the current Spaces — including
      // fullscreen ones — without a membership re-evaluation.
      window.setAlwaysOnTop(true, 'screen-saver')
      window.showInactive()
    }
    // Every session start re-asserts the front of the TOPMOST band: a window
    // z-promoted since the last session — this app's own main window raised by
    // SetForegroundWindow while maximized, or a borderless-fullscreen app —
    // must not cover the bubble until process restart.
    window.moveTop()
  }

  return {
    update(frame) {
      if (window.isDestroyed()) return
      // Live frames cancel any pending settle-hide — whatever armed it, a
      // notice included — so a session starting inside the linger is never
      // hidden by a stale timer; the page's cancelHide is the same rule.
      if (frame.phase === 'connecting' || frame.phase === 'listening') cancelSettleHide()
      // Placing per session start (not per frame) keeps the bubble parked on
      // one display for the whole utterance instead of chasing the cursor.
      if (!placedSession || frame.phase === 'connecting') {
        placedSession = true
        place()
      }
      lastFrame = frame
      window.webContents.send(VOICE_BUBBLE_IPC.frame, frame)
      if (hideAfterSettle && (frame.phase === 'finished' || frame.phase === 'error')) {
        settleHide(settleLingerMs(frame))
      }
    },
    close() {
      cancelSettleHide()
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
