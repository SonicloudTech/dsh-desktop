/**
 * Text-selection popup windows: one toolbar beside the selection and one
 * result window below it. Both macOS windows use nonactivating NSPanels.
 * Electron overlays use showInactive and decline keyboard focus. Pages are baked HTML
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
/** Toolbar window width per UI locale: each fits its button row plus
 * a small slack (the zh and en rows measure differently). */
const TOOLBAR_WIDTHS: Record<TextSelectionUiLocale, number> = { 'zh-CN': 190, 'en-US': 222 }

/** Window seams for tests; Electron-shaped by default. */
export interface PopupWindowDeps {
  createNativeToolbar?: (labels: () => ReturnType<typeof toolbarLabelsFor>) => PopupWindow
  createNativeResult?: (html: string, fallback: () => PopupWindow) => PopupWindow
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
  /** Release a native window's manually dragged position on unpin. */
  resetAnchor?(): void
}

function createPopupWindow(deps: PopupWindowDeps, title: string): BrowserWindow {
  const createWindow = deps.createWindow ?? (options => new BrowserWindow(options))
  const isMac = process.platform === 'darwin'
  const window = createWindow({
    show: false,
    frame: false,
    transparent: true,
    // Let the first click reach the controls while the source app stays active.
    ...(isMac ? { type: 'panel', acceptFirstMouse: true } : {}),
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
  if (isMac) {
    // Changing Space membership on each show can briefly expose an empty desktop over a full-screen app.
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  return window
}

function windowHandle(
  window: BrowserWindow, displayAt: NonNullable<PopupWindowDeps['displayAt']>, page: 'toolbar' | 'result',
): PopupWindow {
  let lastChannel: string | undefined
  let lastPayload: unknown
  let lastLocale: unknown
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
    if (window.isDestroyed()) return
    if (lastLocale !== undefined) window.webContents.send(TEXT_SELECTION_IPC.locale, lastLocale)
    if (lastChannel !== undefined) window.webContents.send(lastChannel, lastPayload)
  })
  const discardHiddenMacResult = (): void => {
    if (process.platform === 'darwin' && page === 'result' && !window.isDestroyed() && !window.isVisible()) {
      window.destroy()
    }
  }
  window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    console.warn(`text-selection: page load failed (${String(code)} ${description} ${url})`)
    if (!isMainFrame) return
    if (!ready && !window.isDestroyed()) {
      pendingShow = false
      window.destroy()
    } else discardHiddenMacResult()
  })
  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.warn(`text-selection: preload failed (${preloadPath}): ${error instanceof Error ? error.message : String(error)}`)
    discardHiddenMacResult()
  })
  return {
    sendCommand(channel: string, payload: unknown): void {
      if (window.isDestroyed()) return
      if (channel === TEXT_SELECTION_IPC.locale) lastLocale = payload
      else {
        lastChannel = channel
        lastPayload = payload
      }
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
  /** Update live labels and the width of a visible or pending toolbar. */
  setLocale(locale: TextSelectionUiLocale): void
  toolbar: PopupWindow
  /** First access creates the hidden window and starts loading its local page. */
  result: PopupWindow
  sendResultCommand(command: TextSelectionResultCommand): void
  /** Place the toolbar above the selection or below it when space is short.
   * Only the latest uncancelled placement is shown after the first paint. */
  showToolbar(x: number, aboveY: number, belowY: number, selectionId: number): void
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
 * Open the toolbar and result windows with the current client language.
 * Both windows join all macOS Spaces, including full-screen apps.
 * @param locale - initial UI language.
 * @param deps - window seams for tests.
 * @returns the popup pair controller.
 */
export function openTextSelectionWindows(locale: TextSelectionUiLocale, deps: PopupWindowDeps = {}): TextSelectionWindows {
  const displayAt = deps.displayAt ?? ((point: { x: number; y: number }) => screen.getDisplayNearestPoint(point))
  const loadUrl = deps.loadUrl ?? ((window, url) => { void window.loadURL(url) })
  const loadPage = (window: BrowserWindow, html: string): void => {
    loadUrl(window, `data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  }
  let toolbarAnchor: { x: number; aboveY: number; belowY: number; selectionId: number } | undefined
  let createNative = deps.createNativeToolbar
  let createNativeResult = deps.createNativeResult
  const toolbarBounds = ({ x, aboveY, belowY }: NonNullable<typeof toolbarAnchor>): Rectangle => {
    const { workArea } = displayAt({ x, y: aboveY })
    const width = TOOLBAR_WIDTHS[locale]
    const left = Math.min(Math.max(x - width / 2, workArea.x), workArea.x + workArea.width - width)
    const aboveTop = aboveY - TOOLBAR_HEIGHT
    const y = aboveTop >= workArea.y + 4 ? aboveTop : belowY
    const top = Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - TOOLBAR_HEIGHT)
    return { x: Math.round(left), y: Math.round(top), width, height: TOOLBAR_HEIGHT }
  }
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
    if (createNative) return toolbarHandle ??= createNative(() => toolbarLabelsFor(locale))
    if (toolbar === undefined || toolbar.isDestroyed() || toolbarHandle === undefined) {
      toolbar = createPopupWindow(deps, 'text-selection-toolbar')
      toolbarHandle = windowHandle(toolbar, displayAt, 'toolbar')
      loadPage(toolbar, buildToolbarHtml(toolbarLabelsFor(locale)))
    }
    return toolbarHandle
  }
  const placeToolbar = (anchor: NonNullable<typeof toolbarAnchor>): void => {
    const bounds = toolbarBounds(anchor)
    const show = (): void => {
      const handle = toolbarWindow()
      handle.sendCommand(TEXT_SELECTION_IPC.toolbarSelection, anchor.selectionId)
      handle.showAt(bounds.x, bounds.y, bounds.width, bounds.height)
    }
    if (!createNative) return show()
    try {
      show()
    } catch (error) {
      console.warn('text-selection: using Electron toolbar after macOS panel failure', error)
      toolbarHandle?.close()
      toolbarHandle = undefined
      createNative = undefined
      show()
    }
  }
  const fallbackResult = (): PopupWindow => {
    createNativeResult = undefined
    resultHandle = undefined
    return resultWindow()
  }
  const resultWindow = (): PopupWindow => {
    if (createNativeResult) {
      if (resultHandle) return resultHandle
      try {
        resultHandle = createNativeResult(buildResultHtml(resultLabelsFor(locale)), fallbackResult)
      } catch {
        return fallbackResult()
      }
      return resultHandle
    }
    if (result === undefined || result.isDestroyed() || resultHandle === undefined) {
      result = createPopupWindow(deps, 'text-selection-result')
      resultHandle = windowHandle(result, displayAt, 'result')
      loadPage(result, buildResultHtml(resultLabelsFor(locale)))
      // A manual drag (bounds leaving the last placed position) makes the
      // window stick until dismissed or unpinned; our own placements match.
      result.on('moved', () => {
        if (result === undefined || result.isDestroyed()) return
        if (process.platform === 'darwin' && !result.isVisible()) return
        const bounds = result.getBounds()
        if (bounds.x !== placed.x || bounds.y !== placed.y) userMoved = true
      })
    }
    return resultHandle
  }
  return {
    get toolbar(): PopupWindow { return toolbarWindow() },
    get result(): PopupWindow { return resultWindow() },
    setLocale(next): void {
      if (locale === next) return
      locale = next
      if (toolbarAnchor && createNative) placeToolbar(toolbarAnchor)
      else if (toolbarAnchor && toolbar && !toolbar.isDestroyed()) toolbar.setBounds(toolbarBounds(toolbarAnchor))
      toolbarHandle?.sendCommand(TEXT_SELECTION_IPC.locale, { locale, labels: toolbarLabelsFor(locale) })
      resultHandle?.sendCommand(TEXT_SELECTION_IPC.locale, { locale, labels: resultLabelsFor(locale) })
    },
    sendResultCommand(command: TextSelectionResultCommand): void {
      resultWindow().sendCommand(TEXT_SELECTION_IPC.resultCommand, command)
    },
    hideToolbar(): void {
      toolbarAnchor = undefined
      toolbarHandle?.hide()
    },
    showToolbar(x: number, aboveY: number, belowY: number, selectionId: number): void {
      toolbarAnchor = { x, aboveY, belowY, selectionId }
      placeToolbar(toolbarAnchor)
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
      resultHandle?.resetAnchor?.()
    },
    hideAll(): void {
      toolbarAnchor = undefined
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
      toolbarAnchor = undefined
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
