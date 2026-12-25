import { EventEmitter } from 'node:events'
import type { BrowserWindow, Rectangle, WebContents } from 'electron'
import { vi } from 'vitest'

/** Build an Electron popup with controllable visibility and renderer events.
 * @returns A fresh window double for the selection feature and popup tests.
 */
export function windowFixture() {
  const events = new EventEmitter()
  const isDestroyed = vi.fn((): boolean => false)
  return {
    setMenu: vi.fn<BrowserWindow['setMenu']>(),
    setAlwaysOnTop: vi.fn<BrowserWindow['setAlwaysOnTop']>(),
    setVisibleOnAllWorkspaces: vi.fn<BrowserWindow['setVisibleOnAllWorkspaces']>(),
    setBounds: vi.fn<BrowserWindow['setBounds']>(),
    getBounds: vi.fn((): Rectangle => ({ x: 0, y: 0, width: 0, height: 0 })),
    isVisible: vi.fn((): boolean => false),
    showInactive: vi.fn<BrowserWindow['showInactive']>(),
    moveTop: vi.fn<BrowserWindow['moveTop']>(),
    hide: vi.fn<BrowserWindow['hide']>(),
    destroy: vi.fn(() => { isDestroyed.mockReturnValue(true) }),
    loadURL: vi.fn<(url: string) => void>(),
    on: events.on.bind(events),
    once: vi.fn(events.once.bind(events)),
    emit: events.emit.bind(events),
    isDestroyed,
    webContents: Object.assign(new EventEmitter(), {
      send: vi.fn<WebContents['send']>(), setWindowOpenHandler: vi.fn<WebContents['setWindowOpenHandler']>(),
    }),
  }
}
