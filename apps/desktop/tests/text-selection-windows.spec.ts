import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindowConstructorOptions, Rectangle } from 'electron'

const native = vi.hoisted(() => ({
  create: vi.fn<(options: BrowserWindowConstructorOptions) => object>(),
}))
vi.mock('electron', () => ({
  // Constructing the mocked class hands the fixture to the module's default
  // createWindow path, so the test never crosses into a BrowserWindow cast.
  BrowserWindow: function (options: BrowserWindowConstructorOptions) { return native.create(options) },
  screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) },
}))

import { openTextSelectionWindows } from '../src/text-selection/popup-windows.ts'
import { TEXT_SELECTION_IPC } from '../src/text-selection/text-selection-api.ts'

afterEach(() => { vi.clearAllMocks() })

function windowFixture() {
  return {
    setMenu: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setBounds: vi.fn(),
    getBounds: vi.fn((): Rectangle => ({ x: 0, y: 0, width: 0, height: 0 })),
    isVisible: vi.fn((): boolean => false),
    showInactive: vi.fn(),
    moveTop: vi.fn(),
    hide: vi.fn(),
    destroy: vi.fn(),
    loadURL: vi.fn(),
    on: vi.fn(),
    isDestroyed: vi.fn((): boolean => false),
    webContents: { send: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn() },
  }
}

/** Open the popup pair through the default (mocked Electron) construction
 * path; `created` and `titles` mirror creation order. */
function popups(): {
  controller: ReturnType<typeof openTextSelectionWindows>
  created: ReturnType<typeof windowFixture>[]
  titles: string[]
  options: BrowserWindowConstructorOptions[]
} {
  const created: ReturnType<typeof windowFixture>[] = []
  const titles: string[] = []
  const options: BrowserWindowConstructorOptions[] = []
  native.create.mockImplementation((createOptions) => {
    const window = windowFixture()
    created.push(window)
    titles.push(String(createOptions.title))
    options.push(createOptions)
    return window
  })
  const controller = openTextSelectionWindows('zh-CN')
  return { controller, created, titles, options }
}

const SHOW_RESULT = { type: 'show-result', original: '你好', content: 'translating', pinned: false, from: 'zh', to: 'en', detected: 'zh' } as const
const DONE = { type: 'done', original: '你好', content: 'hello', pinned: false, from: 'zh', to: 'en', detected: 'zh' } as const

describe('openTextSelectionWindows destroyed-window recreation', () => {
  it('recreates the result window the page closed and keeps delivering commands', () => {
    const { controller, created, titles } = popups()
    controller.showResult(400, 200, 100, 300)
    expect(titles).toEqual(['text-selection-result'])
    controller.sendResultCommand(SHOW_RESULT)
    expect(created[0]!.webContents.send).toHaveBeenCalledWith(TEXT_SELECTION_IPC.resultCommand, SHOW_RESULT)
    // The renderer closed its own window (a page-side window close call).
    created[0]!.isDestroyed.mockReturnValue(true)
    controller.showResult(400, 200, 100, 300)
    expect(titles).toEqual(['text-selection-result', 'text-selection-result'])
    expect(created[1]!.setBounds).toHaveBeenCalled()
    controller.sendResultCommand(DONE)
    expect(created[1]!.webContents.send).toHaveBeenCalledWith(TEXT_SELECTION_IPC.resultCommand, DONE)
    // The destroyed window swallows nothing: it received exactly its one command.
    expect(created[0]!.webContents.send).toHaveBeenCalledTimes(1)
  })

  it('recreates the toolbar window after a destroy', () => {
    const { controller, created, titles } = popups()
    controller.showToolbar(400, 200, 300)
    expect(titles).toEqual(['text-selection-toolbar'])
    // The zh toolbar fits its button row — no dead space after the close icon.
    expect(created[0]!.setBounds).toHaveBeenCalledWith(expect.objectContaining({ width: 190 }))
    created[0]!.isDestroyed.mockReturnValue(true)
    controller.showToolbar(400, 200, 300)
    expect(titles).toEqual(['text-selection-toolbar', 'text-selection-toolbar'])
    expect(created[1]!.showInactive).toHaveBeenCalled()
  })

  it('reports the result window visibility for outside-click persistence', () => {
    const { controller, created } = popups()
    expect(controller.resultVisible()).toBe(false)
    controller.showResult(400, 200, 100, 300)
    created[0]!.isVisible.mockReturnValue(true)
    expect(controller.resultVisible()).toBe(true)
  })

  it('creates the result window movable so the drag handle can work', () => {
    const { controller, options } = popups()
    controller.showResult(400, 200, 100, 300)
    // A non-movable window silently ignores every app-region drag.
    expect(options[0]!.movable).not.toBe(false)
  })

  it('holds the result window where the user dragged it until dismissed', () => {
    const { controller, created } = popups()
    controller.showResult(400, 200, 100, 300)
    // Simulate a manual drag: the bounds leave the placed position.
    created[0]!.getBounds.mockReturnValue({ x: 500, y: 500, width: 463, height: 400 })
    const moved = created[0]!.on.mock.calls.find(args => args[0] === 'moved')?.[1] as () => void
    moved()
    controller.showResult(1000, 600, 100, 300)
    expect(created[0]!.setBounds).toHaveBeenLastCalledWith({ x: 500, y: 500, width: 463, height: 400 })
    // Dismissal forgets the drag: the next show re-anchors to the selection.
    controller.hideAll()
    controller.showResult(1000, 600, 100, 300)
    expect(created[0]!.setBounds).toHaveBeenLastCalledWith({ x: 769, y: 608, width: 463, height: 300 })
  })
})
