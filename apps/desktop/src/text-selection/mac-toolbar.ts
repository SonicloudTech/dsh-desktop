/** Native, nonactivating selection toolbar for the Electron main thread on macOS. */
import { app, type Rectangle } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PopupWindow } from './popup-windows.ts'
import { TEXT_SELECTION_IPC, type TextSelectionAction, type TextSelectionToolbarLabels } from './text-selection-api.ts'

const actions = ['translate-click', 'copy-click', 'toolbar-close'] as const
type ToolbarAction = Extract<TextSelectionAction, { selectionId: number }>

/** Load the signed AppKit handlers shared by both selection panels.
 * @returns The native library for this desktop build.
 */
export function loadMacPanels() {
  const koffi: typeof import('koffi').default = createRequire(import.meta.url)('koffi')
  return koffi.load(app.isPackaged ? join(process.resourcesPath, 'mac-toolbar.dylib')
    : fileURLToPath(new URL('./mac-toolbar.dylib', import.meta.url)))
}

function loadPanel() {
  const library = loadMacPanels()
  return {
    show: library.func('int DSHSelectionShow(int x, int y, int width, int height, const char *translate, const char *copy, const char *close)') as
      (x: number, y: number, width: number, height: number, translate: string, copy: string, close: string) => number,
    takeAction: library.func('int DSHSelectionTakeAction(void)') as () => number,
    hide: library.func('void DSHSelectionHide(void)') as () => void,
    close: library.func('void DSHSelectionClose(void)') as () => void,
  }
}

/**
 * Drain native clicks only while the panel is visible. Each placement clears any unfinished press.
 * @param labels - Current localized toolbar text.
 * @param onAction - Dispatch through the same selection checks as the Electron toolbar.
 * @param panel - AppKit operations for this toolbar.
 * @returns A window handle in Electron screen coordinates.
 */
export function openMacToolbar(
  labels: () => TextSelectionToolbarLabels, onAction: (action: ToolbarAction) => void, panel = loadPanel(),
): PopupWindow {
  let bounds: Rectangle | undefined
  let selectionId: number | undefined
  let timer: NodeJS.Timeout | undefined
  const stop = (): void => {
    if (timer) clearInterval(timer)
    timer = undefined
    selectionId = undefined
    bounds = undefined
  }
  return {
    sendCommand(channel, payload) {
      if (channel === TEXT_SELECTION_IPC.toolbarSelection && typeof payload === 'number') selectionId = payload
    },
    showAt(x, y, width, height) {
      const { translate, copy, close } = labels()
      if (!panel.show(x, y, width, height, translate, copy, close)) throw new Error('macOS selection panel unavailable')
      bounds = { x, y, width, height }
      timer ??= setInterval(() => {
        const type = actions[panel.takeAction() - 1]
        if (type && selectionId !== undefined) onAction({ type, selectionId })
      }, 16)
    },
    hide() { stop(); panel.hide() },
    close() { stop(); panel.close() },
    visible: () => !!bounds,
    containsPoint(x, y) {
      return !!bounds && x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height
    },
  }
}
