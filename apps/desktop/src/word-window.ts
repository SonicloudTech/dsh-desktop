/**
 * The word-conversion mini window: one small, non-focus-stealing, always-on-top
 * card at the bottom of the cursor's display. Unlike the voice bubble it must
 * accept clicks (its `done` phase carries action buttons) while still never
 * taking keyboard focus from the app the user is working in. The main process
 * owns all timing — the page only renders the frames it receives.
 * @module desktop/word-window
 */

import { app } from 'electron'
import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORD_WINDOW_IPC, type WordWindowFrame } from './word-window-api.ts'

/** Card size; wide enough for a path line, small enough to sit in a corner. */
const CARD_WIDTH = 380
const CARD_HEIGHT = 132
/** Corner margin from the work-area edges. */
const CARD_MARGIN = 16

/** The mini-window controller the polling loop drives. */
export interface WordWindow {
  /** Forward one frame; the first frame shows the window. */
  update(frame: WordWindowFrame): void
  /** Hide the card without destroying the window (a new task reuses it). */
  hide(): void
  /** Register the page's action handlers; call once per process. */
  onActions(handlers: { open: () => void; folder: () => void; dismiss: () => void }): void
  /** Destroy the window. */
  close(): void
}

/** Structural screen probes the placement needs; Electron-shaped by default. */
export interface WordWindowDeps {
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
 * Open the mini window loading `renderer/word-window.html`, kept hidden until
 * the first frame.
 * @param deps - window seams for tests; defaults resolve from `electron`.
 * @returns the window controller.
 */
export function openWordWindow(deps: WordWindowDeps = {}): WordWindow {
  const createWindow = deps.createWindow ?? (options => new BrowserWindow(options))
  const cursorPoint = deps.cursorPoint ?? (() => screen.getCursorScreenPoint())
  const displayAt = deps.displayAt ?? ((point: { x: number; y: number }) => screen.getDisplayNearestPoint(point))
  const loadFile = deps.loadFile ?? ((window, path) => { void window.loadFile(path) })
  const window = createWindow({
    show: false,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    frame: false,
    transparent: true,
    // The card's buttons must stay clickable, but the window may never take
    // keyboard focus from whatever app the user is working in.
    focusable: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    title: 'word-window',
    webPreferences: {
      preload: fileURLToPath(new URL('./preload-word-window.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })
  window.setMenu(null)
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  // The frame channel is last-value: a frame pushed before the page's listener
  // exists replays once the page finishes loading.
  let lastFrame: WordWindowFrame | undefined
  window.webContents.on('did-finish-load', () => {
    if (window.isDestroyed() || lastFrame === undefined) return
    window.webContents.send(WORD_WINDOW_IPC.frame, lastFrame)
  })
  loadFile(window, join(app.getAppPath(), 'renderer', 'word-window.html'))

  const place = (): void => {
    const workArea = displayAt(cursorPoint()).workArea
    window.setBounds({
      x: workArea.x + workArea.width - CARD_WIDTH - CARD_MARGIN,
      y: workArea.y + workArea.height - CARD_HEIGHT - CARD_MARGIN,
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
    })
    // Re-assert the front of the topmost band on every show: a window
    // z-promoted since the last task must not cover the card.
    window.setAlwaysOnTop(true, 'screen-saver')
    window.showInactive()
  }

  return {
    update(frame) {
      if (window.isDestroyed()) return
      lastFrame = frame
      if (!window.isVisible()) place()
      window.webContents.send(WORD_WINDOW_IPC.frame, frame)
    },
    hide() {
      if (!window.isDestroyed() && window.isVisible()) window.hide()
    },
    onActions({ open, folder, dismiss }) {
      // The page's `ipcRenderer.send` lands on `ipcMain`, not on the window's
      // own event emitter; one window per run keeps the channels unambiguous.
      ipcMain.on(WORD_WINDOW_IPC.open, () => { open() })
      ipcMain.on(WORD_WINDOW_IPC.folder, () => { folder() })
      ipcMain.on(WORD_WINDOW_IPC.dismiss, () => { dismiss() })
    },
    close() {
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
