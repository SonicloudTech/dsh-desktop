/**
 * Text-selection popup windows: one toolbar beside the selection and one
 * result window below it, both frameless transparent overlays that never
 * steal focus from the app the user selected in. Pages are baked HTML
 * strings (see popup-html.ts) loaded as data URLs — zero renderer asset
 * files. The result command carries a last-value replay so a frame pushed
 * before the page finishes loading is not lost (the voice-bubble window's
 * proven pattern).
 * @module desktop/text-selection/popup-windows
 */

import { screen, BrowserWindow, type Rectangle } from 'electron'
import { fileURLToPath } from 'node:url'
import { TEXT_SELECTION_IPC, type TextSelectionResultCommand } from './text-selection-api.ts'
import { buildResultHtml, buildToolbarHtml, resultLabelsFor, toolbarLabelsFor, type TextSelectionUiLocale } from './popup-html.ts'

/** Result window geometry. */
const RESULT_WIDTH = 463
const TOOLBAR_HEIGHT = 42
/** Toolbar window width per UI locale: each fits its baked button row plus
 * a small slack (the zh and en rows measure differently). */
const TOOLBAR_WIDTHS: Record<TextSelectionUiLocale, number> = { 'zh-CN': 190, 'en-US': 222 }

/** Window seams for tests; Electron-shaped by default. */
export interface PopupWindowDeps {
  createWindow?: (options: Electron.BrowserWindowConstructorOptions) => BrowserWindow
  loadUrl?: (window: BrowserWindow, url: string) => void
  displayAt?: (point: { x: number; y: number }) => { workArea: Rectangle }
}

/** One popup window handle: send with replay, show/hide, hit-test. */
export interface PopupWindow {
  sendCommand(channel: string, payload: unknown): void
  showAt(x: number, y: number, width: number, height: number): void
  hide(): void
  close(): void
  visible(): boolean
  containsPoint(x: number, y: number): boolean
}

function createPopupWindow(deps: PopupWindowDeps, title: string): BrowserWindow {
  const createWindow = deps.createWindow ?? (options => new BrowserWindow(options))
  const window = createWindow({
    show: false,
    frame: false,
    transparent: true,
    focusable: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    title,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload-text-selection.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  })
  window.setMenu(null)
  window.setAlwaysOnTop(true, 'screen-saver')
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  return window
}

function windowHandle(
  window: BrowserWindow, displayAt: NonNullable<PopupWindowDeps['displayAt']>, page: 'toolbar' | 'result',
): PopupWindow {
  let lastChannel: string | undefined
  let lastPayload: unknown
  let ready = page === 'result'
  let pendingShow = false
  const reveal = (): void => {
    if (window.isDestroyed()) return
    if (!window.isVisible()) window.showInactive()
    if (page === 'result') window.moveTop()
  }
  if (!ready) {
    window.once('ready-to-show', () => {
      ready = true
      if (!pendingShow) return
      pendingShow = false
      reveal()
    })
  }
  window.webContents.on('did-finish-load', () => {
    if (window.isDestroyed() || lastChannel === undefined) return
    window.webContents.send(lastChannel, lastPayload)
  })
  window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    console.warn(`text-selection: page load failed (${String(code)} ${description} ${url})`)
    if (!ready && isMainFrame && !window.isDestroyed()) {
      pendingShow = false
      window.destroy()
    }
  })
  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.warn(`text-selection: preload failed (${preloadPath}): ${error instanceof Error ? error.message : String(error)}`)
  })
  return {
    sendCommand(channel: string, payload: unknown): void {
      lastChannel = channel
      lastPayload = payload
      if (window.isDestroyed()) return
      window.webContents.send(channel, payload)
    },
    showAt(x: number, y: number, width: number, height: number): void {
      if (window.isDestroyed()) return
      const { workArea } = displayAt({ x, y })
      const left = Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - width)
      const top = Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - height)
      window.setBounds({ x: Math.round(left), y: Math.round(top), width, height })
      // Keep the latest bounds while the toolbar paints its first frame.
      if (ready) reveal()
      else pendingShow = true
    },
    hide(): void {
      pendingShow = false
      if (!window.isDestroyed() && window.isVisible()) window.hide()
    },
    close(): void {
      pendingShow = false
      if (!window.isDestroyed()) window.destroy()
    },
    visible(): boolean {
      return !window.isDestroyed() && window.isVisible()
    },
    containsPoint(x: number, y: number): boolean {
      if (window.isDestroyed() || !window.isVisible()) return false
      const b = window.getBounds()
      return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height
    },
  }
}

/** The popup pair the orchestrator drives. */
export interface TextSelectionWindows {
  toolbar: PopupWindow
  result: PopupWindow
  sendResultCommand(command: TextSelectionResultCommand): void
  /** Place the toolbar above the selection or below it when space is short.
   * Only the latest uncancelled placement is shown after the first paint. */
  showToolbar(x: number, aboveY: number, belowY: number): void
  /** Dismiss the toolbar alone; the result window stays. */
  hideToolbar(): void
  /** Anchor (x, belowY) prefers below the selection, then above (aboveY is
   * the selection's top minus chrome), then the work-area clamp. */
  showResult(x: number, belowY: number, aboveY: number, height: number): void
  /** Whether the result window is showing — an outside click keeps it. */
  resultVisible(): boolean
  /** Forget a user drag: the next show re-anchors to the selection. */
  resetResultAnchor(): void
  hideAll(): void
  anyVisible(): boolean
  containsPoint(x: number, y: number): boolean
  close(): void
}

/**
 * Open the toolbar and result windows with the locale's pages baked in.
 * @param locale - UI locale the baked copy resolves on.
 * @param deps - window seams for tests.
 * @returns the popup pair controller.
 */
export function openTextSelectionWindows(locale: TextSelectionUiLocale, deps: PopupWindowDeps = {}): TextSelectionWindows {
  const displayAt = deps.displayAt ?? ((point: { x: number; y: number }) => screen.getDisplayNearestPoint(point))
  const loadUrl = deps.loadUrl ?? ((window, url) => { void window.loadURL(url) })
  const loadPage = (window: BrowserWindow, html: string): void => {
    loadUrl(window, `data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  }
  const toolbarWidth = TOOLBAR_WIDTHS[locale]
  let toolbar: BrowserWindow | undefined
  let result: BrowserWindow | undefined
  let toolbarHandle: PopupWindow | undefined
  let resultHandle: PopupWindow | undefined
  let userMoved = false
  let placed = { x: 0, y: 0 }
  // A destroyed window (the page closed itself, the renderer crashed) is
  // recreated on the next use; a stale reference would silently no-op every
  // command through the isDestroyed guards.
  const toolbarWindow = (): PopupWindow => {
    if (toolbar === undefined || toolbar.isDestroyed() || toolbarHandle === undefined) {
      toolbar = createPopupWindow(deps, 'text-selection-toolbar')
      toolbarHandle = windowHandle(toolbar, displayAt, 'toolbar')
      loadPage(toolbar, buildToolbarHtml(toolbarLabelsFor(locale)))
    }
    return toolbarHandle
  }
  const resultWindow = (): PopupWindow => {
    if (result === undefined || result.isDestroyed() || resultHandle === undefined) {
      result = createPopupWindow(deps, 'text-selection-result')
      resultHandle = windowHandle(result, displayAt, 'result')
      loadPage(result, buildResultHtml(resultLabelsFor(locale)))
      // A manual drag (bounds leaving the last placed position) makes the
      // window stick until dismissed or unpinned; our own placements match.
      result.on('moved', () => {
        if (result === undefined || result.isDestroyed()) return
        const bounds = result.getBounds()
        if (bounds.x !== placed.x || bounds.y !== placed.y) userMoved = true
      })
    }
    return resultHandle
  }
  return {
    get toolbar(): PopupWindow { return toolbarWindow() },
    get result(): PopupWindow { return resultWindow() },
    sendResultCommand(command: TextSelectionResultCommand): void {
      resultWindow().sendCommand(TEXT_SELECTION_IPC.resultCommand, command)
    },
    hideToolbar(): void {
      toolbarHandle?.hide()
    },
    showToolbar(x: number, aboveY: number, belowY: number): void {
      const { workArea } = displayAt({ x, y: aboveY })
      const left = Math.min(Math.max(x - toolbarWidth / 2, workArea.x), workArea.x + workArea.width - toolbarWidth)
      const aboveTop = aboveY - TOOLBAR_HEIGHT
      // Above the selection is the home position; below wins when the top
      // edge would leave the work area (selection near the screen top).
      const belowTop = Math.min(belowY, workArea.y + workArea.height - TOOLBAR_HEIGHT)
      const top = aboveTop >= workArea.y + 4 ? aboveTop : belowTop
      toolbarWindow().showAt(left, top, toolbarWidth, TOOLBAR_HEIGHT)
    },
    showResult(x: number, belowY: number, aboveY: number, height: number): void {
      if (userMoved && result !== undefined) {
        // The user dragged the window: hold its position and size; only the
        // work-area clamp still applies.
        const bounds = result.getBounds()
        resultWindow().showAt(bounds.x, bounds.y, bounds.width, bounds.height)
        return
      }
      const { workArea } = displayAt({ x, y: belowY })
      const left = Math.min(Math.max(x - RESULT_WIDTH / 2, workArea.x), workArea.x + workArea.width - RESULT_WIDTH)
      const belowTop = belowY + 8
      const aboveTop = aboveY - height - 8
      let top = belowTop
      if (belowTop + height > workArea.y + workArea.height) {
        top = aboveTop >= workArea.y ? aboveTop : Math.max(workArea.y, workArea.y + workArea.height - height - 8)
      }
      resultWindow().showAt(left, top, RESULT_WIDTH, height)
      placed = { x: Math.round(left), y: Math.round(top) }
    },
    resultVisible(): boolean {
      return resultHandle?.visible() ?? false
    },
    resetResultAnchor(): void {
      userMoved = false
    },
    hideAll(): void {
      toolbarHandle?.hide()
      resultHandle?.hide()
      userMoved = false
    },
    anyVisible(): boolean {
      return (toolbarHandle?.visible() ?? false) || (resultHandle?.visible() ?? false)
    },
    containsPoint(x: number, y: number): boolean {
      return (toolbarHandle?.containsPoint(x, y) ?? false) || (resultHandle?.containsPoint(x, y) ?? false)
    },
    close(): void {
      toolbarHandle?.close()
      resultHandle?.close()
      toolbar = undefined
      result = undefined
      toolbarHandle = undefined
      resultHandle = undefined
      userMoved = false
    },
  }
}
