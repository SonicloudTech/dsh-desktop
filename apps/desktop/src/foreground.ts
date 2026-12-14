/** Bringing one desktop window to the foreground through the platform's regular path. */

import type { BrowserWindow } from 'electron'

/** Native symbols the Windows path walks through, already loaded. */
export interface ForegroundApi {
  getForegroundWindow(): object | null
  getWindowThreadProcessId(window: object, processId: null): number
  attachThreadInput(foreground: number, ours: number, attach: 0 | 1): number
  setForegroundWindow(window: object): number
  flashWindow(window: object, invert: 0 | 1): number
}

/**
 * Load the user32/kernel32 symbols; a test seam, production resolves koffi.
 * @returns the callable symbol table.
 */
const loadApi = async (): Promise<ForegroundApi> => {
  const { default: koffi } = await import('koffi')
  const user32 = koffi.load('user32.dll')
  return {
    getForegroundWindow: user32.func('void *GetForegroundWindow()'),
    getWindowThreadProcessId: user32.func('uint32_t GetWindowThreadProcessId(void *window, uint32_t *processId)'),
    attachThreadInput: user32.func('int __stdcall AttachThreadInput(uint32_t foreground, uint32_t ours, int attach)'),
    setForegroundWindow: user32.func('int __stdcall SetForegroundWindow(void *window)'),
    flashWindow: user32.func('int __stdcall FlashWindow(void *window, int invert)'),
  } as ForegroundApi
}

/**
 * Bring one window to the foreground through the platform's documented path.
 * Windows attaches this process's input thread to the current foreground
 * thread — the sanctioned way `SetForegroundWindow` succeeds for a process
 * that did not receive the last input event; no window style changes, so
 * nothing needs releasing later. When the foreground is held by a process the
 * attach cannot reach (an elevated window), the taskbar flashes and the call
 * resolves false. macOS has no foreground lock: show plus focus is the path.
 * @param window - the window to bring forward.
 * @param api - native symbol seam; defaults to koffi on Windows.
 * @returns whether the window reached the foreground.
 */
export async function bringToFront(
  window: BrowserWindow,
  api: Promise<ForegroundApi> | undefined = process.platform === 'win32' ? loadApi() : undefined,
): Promise<boolean> {
  if (api === undefined) {
    window.show()
    window.focus()
    return true
  }
  try {
    return bringToFrontWindows(window, await api)
  } catch (error) {
    console.warn('desktop wake: foreground attach failed', error)
    return false
  }
}

function bringToFrontWindows(window: BrowserWindow, api: ForegroundApi): boolean {
  if (window.isDestroyed()) return false
  // The buffer's bytes are the HWND value; koffi accepts a BigInt as a
  // pointer argument, while a Buffer would pass the buffer's own address.
  const handle = window.getNativeWindowHandle().readBigUInt64LE() as unknown as object
  const foreground = api.getForegroundWindow()
  const foregroundThread = foreground === null ? 0 : api.getWindowThreadProcessId(foreground, null)
  if (foregroundThread === 0) {
    // No foreground window owns the input: the plain call is already legal.
    window.focus()
    return true
  }
  // Attach the window's own GUI thread (Chromium's UI thread owns the HWND),
  // not this Node thread: SetForegroundWindow checks the target window's
  // input-queue attachment, so attaching any other thread leaves it denied.
  const windowThread = api.getWindowThreadProcessId(handle, null)
  if (windowThread === 0) {
    window.focus()
    return true
  }
  if (foregroundThread === windowThread) {
    window.focus()
    return true
  }
  const attached = api.attachThreadInput(foregroundThread, windowThread, 1)
  try {
    const reached = api.setForegroundWindow(handle) !== 0
    if (!reached) api.flashWindow(handle, 1)
    return reached
  } finally {
    if (attached !== 0) api.attachThreadInput(foregroundThread, windowThread, 0)
  }
}
