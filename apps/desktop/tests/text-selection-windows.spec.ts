import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindowConstructorOptions } from 'electron'
import { windowFixture } from './text-selection-window-fixture.ts'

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
import { openMacToolbar } from '../src/text-selection/mac-toolbar.ts'
import { openMacResult } from '../src/text-selection/mac-result.ts'
import { TEXT_SELECTION_IPC } from '../src/text-selection/text-selection-api.ts'

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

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

const SHOW_RESULT = {
  type: 'show-result', revision: 1, original: '你好', truncated: false, content: 'translating', contentLanguage: null,
  pinned: false, from: 'zh', to: 'en', detected: 'zh',
} as const
const DONE = { ...SHOW_RESULT, type: 'done', revision: 2, content: 'hello', contentLanguage: 'en' } as const

describe('selection popups across desktops', () => {
  it('uses the preloaded macOS result at the first selection even if the hidden window moved', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    const { controller, created } = popups()
    const prepared = controller.result
    const window = created[0]!
    window.getBounds.mockReturnValue({ x: 200, y: 100, width: 800, height: 600 })
    window.emit('moved')
    window.webContents.emit('did-finish-load')
    expect(controller.anyVisible()).toBe(false)
    controller.showResult(400, 300, 200, 300)
    controller.sendResultCommand(SHOW_RESULT)
    expect(controller.result).toBe(prepared)
    expect(window.loadURL).toHaveBeenCalledOnce()
    expect(window.setBounds).toHaveBeenCalledWith({ x: 169, y: 308, width: 463, height: 300 })
    expect(window.showInactive).toHaveBeenCalledOnce()
    expect(window.webContents.send).toHaveBeenCalledWith(TEXT_SELECTION_IPC.resultCommand, SHOW_RESULT)
  })

  it.each(['did-fail-load', 'preload-error'])('replaces a hidden macOS result after %s', (event) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { controller, created } = popups()
    const prepared = controller.result
    const window = created[0]!
    if (event === 'did-fail-load') window.webContents.emit(event, {}, -2, 'failed', 'data:', true)
    else window.webContents.emit(event, {}, 'preload.cjs', new Error('unavailable'))
    expect(window.destroy).toHaveBeenCalledOnce()
    controller.showResult(400, 300, 200, 300)
    expect(controller.result).not.toBe(prepared)
    expect(created[1]!.showInactive).toHaveBeenCalledOnce()
  })

  it('creates first-click macOS panels on all Spaces, including after recreation', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    const { controller, created, options } = popups()
    const showBoth = (): void => {
      controller.showToolbar(400, 200, 300, 1)
      controller.showResult(400, 300, 200, 300)
    }
    showBoth()
    created[0]!.emit('ready-to-show')
    controller.hideAll()
    showBoth()
    expect(created).toHaveLength(2)
    controller.close()
    showBoth()
    expect(created).toHaveLength(4)
    for (const [index, window] of created.entries()) {
      expect(options[index]).toMatchObject({
        type: 'panel',
        acceptFirstMouse: true,
        show: false,
        focusable: false,
        fullscreenable: false,
      })
      expect(window.setVisibleOnAllWorkspaces).toHaveBeenCalledExactlyOnceWith(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      })
      expect(window.setVisibleOnAllWorkspaces).toHaveBeenCalledBefore(window.loadURL)
    }
  })

  it('keeps Windows popups non-focusable without macOS panel settings', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const { controller, created, options } = popups()
    controller.showToolbar(400, 200, 300, 2)
    controller.showResult(400, 300, 200, 300)
    expect(created).toHaveLength(2)
    for (const [index, window] of created.entries()) {
      expect(options[index]).toMatchObject({ show: false, focusable: false })
      expect(options[index]).not.toHaveProperty('type')
      expect(options[index]).not.toHaveProperty('acceptFirstMouse')
      expect(window.setVisibleOnAllWorkspaces).not.toHaveBeenCalled()
    }
  })
})

describe('native macOS toolbar', () => {
  afterEach(() => { vi.useRealTimers() })

  function fixture() {
    vi.useFakeTimers()
    const panel = { show: vi.fn(() => 1), takeAction: vi.fn(() => 0), hide: vi.fn(), close: vi.fn() }
    const dispatch = vi.fn()
    const windows = openTextSelectionWindows('zh-CN', {
      createNativeToolbar: labels => openMacToolbar(labels, dispatch, panel),
    })
    return { panel, dispatch, windows }
  }

  it('clamps both languages, keeps the drag on relabel and removes the hit area on hide', () => {
    const { windows, panel, dispatch } = fixture()
    windows.showToolbar(1915, 220, 240, 7)
    expect(panel.show).toHaveBeenCalledWith(1730, 178, 190, 42, '翻译', '复制', '关闭')
    expect(windows.containsPoint(1700, 180)).toBe(false)
    windows.setLocale('en-US')
    expect(panel.show).toHaveBeenCalledWith(1698, 178, 222, 42, 'Translate', 'Copy', 'Close')
    expect(windows.containsPoint(1700, 180)).toBe(true)
    panel.takeAction.mockReturnValueOnce(2)
    vi.advanceTimersByTime(40)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'copy-click', selectionId: 7 })
    windows.hideToolbar()
    expect(windows.containsPoint(1700, 180)).toBe(false)
    expect(windows.anyVisible()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    windows.setLocale('zh-CN')
    expect(panel.show).toHaveBeenCalledTimes(2)
    windows.close()
  })

  it('uses the current drag, closes on teardown and can open a new panel after sign-in', () => {
    const { windows, panel, dispatch } = fixture()
    windows.showToolbar(400, 200, 300, 1)
    windows.showToolbar(410, 200, 300, 2)
    expect(vi.getTimerCount()).toBe(1)
    panel.takeAction.mockReturnValueOnce(1)
    vi.advanceTimersByTime(40)
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'translate-click', selectionId: 2 })
    windows.close()
    expect(panel.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    windows.showToolbar(400, 200, 300, 3)
    panel.takeAction.mockReturnValueOnce(3)
    vi.advanceTimersByTime(40)
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'toolbar-close', selectionId: 3 })
    windows.hideAll()
    expect(vi.getTimerCount()).toBe(0)
    windows.close()
  })

  it('closes a failed native panel before showing the Electron fallback and leaves the result window alone', () => {
    const { windows, panel } = fixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = windowFixture()
    const fallback = windowFixture()
    native.create.mockReturnValueOnce(result).mockReturnValueOnce(fallback)
    windows.showResult(400, 300, 200, 300)
    panel.show.mockReturnValueOnce(0)
    windows.showToolbar(400, 200, 300, 9)
    windows.showToolbar(400, 200, 300, 10)
    expect(panel.close).toHaveBeenCalledBefore(fallback.loadURL)
    expect(panel.show).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledOnce()
    expect(fallback.webContents.send).toHaveBeenCalledWith(TEXT_SELECTION_IPC.toolbarSelection, 10)
    expect(result.hide).not.toHaveBeenCalled()
    windows.close()
  })
})

describe('native macOS result', () => {
  afterEach(() => { vi.useRealTimers() })

  function fixture() {
    vi.useFakeTimers()
    const panel = {
      open: vi.fn(() => 1), show: vi.fn(() => 1), hide: vi.fn(), close: vi.fn(), resetAnchor: vi.fn(),
      take: vi.fn<() => string | null>(() => null), send: vi.fn(), reply: vi.fn(), contains: vi.fn(() => 1),
    }
    const dispatch = vi.fn<Parameters<typeof openMacResult>[1]>()
    const fallback = windowFixture()
    native.create.mockReturnValue(fallback)
    const windows = openTextSelectionWindows('zh-CN', {
      createNativeResult: (html, recover) => openMacResult(html, dispatch, recover, panel),
    })
    const receive = (key: number, action: object, placement = 1): void => {
      panel.take.mockReturnValueOnce(JSON.stringify([key, placement, action]))
      vi.advanceTimersByTime(16)
    }
    return { windows, panel, dispatch, fallback, receive }
  }

  it('reuses the hidden page, resets drag on unpin and releases queued actions on close', () => {
    const { windows, panel, dispatch, receive } = fixture()
    const prepared = windows.result
    expect(panel.open).toHaveBeenCalledWith(expect.stringContaining('id="pin"'), expect.stringContaining('deliverSelection'))
    expect(panel.show).not.toHaveBeenCalled()
    expect(windows.anyVisible()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    windows.showResult(400, 300, 200, 300)
    expect(panel.show).toHaveBeenCalledWith(169, 308, 463, 300)
    expect(windows.result).toBe(prepared)
    expect(windows.containsPoint(300, 400)).toBe(true)
    windows.sendResultCommand(DONE)
    expect(panel.send).toHaveBeenCalledWith(0, JSON.stringify([TEXT_SELECTION_IPC.resultCommand, DONE, 1]))
    windows.setLocale('en-US')
    expect(panel.send).toHaveBeenLastCalledWith(1, expect.stringContaining('"locale":"en-US"'))
    const actions = [
      { type: 'from-change', from: 'auto' }, { type: 'target-change', to: 'ja' },
      { type: 'pin-toggle', pinned: true }, { type: 'regenerate' }, { type: 'close' },
    ]
    actions.forEach((action, i) => receive(i, action))
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual(actions)
    windows.resetResultAnchor()
    expect(panel.resetAnchor).toHaveBeenCalledOnce()
    windows.hideAll()
    expect(windows.containsPoint(300, 400)).toBe(false)
    expect(panel.hide).toHaveBeenCalledOnce()
    windows.close()
    expect(panel.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects stale presses, invalid languages and actions reserved for the toolbar', () => {
    const { windows, dispatch, panel, receive } = fixture()
    windows.showResult(400, 300, 200, 300)
    windows.showResult(500, 300, 200, 300)
    receive(1, { type: 'close' })
    receive(2, { type: 'target-change', to: 'auto' }, 2)
    receive(3, { type: 'translate-click', selectionId: 2 }, 2)
    receive(4, { type: 'pin-toggle', pinned: 1 }, 2)
    receive(5, { type: 'copy-original', revision: '1' }, 2)
    expect(dispatch).not.toHaveBeenCalled()
    expect(panel.reply).toHaveBeenCalledTimes(5)
    expect(vi.getTimerCount()).toBe(1)
    windows.close()
  })

  it('acknowledges the clipboard write only for the same placement', async () => {
    const { windows, panel, dispatch, receive } = fixture()
    windows.showResult(400, 300, 200, 300)
    const copy = Promise.withResolvers<boolean>()
    dispatch.mockReturnValueOnce(copy.promise)
    receive(1, { type: 'copy-content', revision: 2 })
    expect(panel.reply).not.toHaveBeenCalled()
    copy.resolve(true)
    await copy.promise
    expect(panel.reply).toHaveBeenCalledExactlyOnceWith(1, 1)
    const delayed = Promise.withResolvers<boolean>()
    dispatch.mockReturnValueOnce(delayed.promise)
    receive(2, { type: 'copy-original', revision: 2 })
    windows.hideAll()
    delayed.resolve(true)
    await delayed.promise
    expect(panel.reply).toHaveBeenCalledOnce()
    windows.close()
  })

  it.each(['open', 'show', 'web process'])('keeps the translation available after a %s failure', (stage) => {
    const { windows, panel, fallback } = fixture()
    if (stage === 'open') panel.open.mockReturnValue(0)
    if (stage === 'show') panel.show.mockReturnValue(0)
    windows.showResult(400, 300, 200, 300)
    windows.sendResultCommand(DONE)
    if (stage === 'web process') {
      panel.take.mockReturnValueOnce('failed')
      vi.advanceTimersByTime(16)
    }
    expect(fallback.showInactive).toHaveBeenCalledOnce()
    expect(fallback.webContents.send).toHaveBeenCalledWith(TEXT_SELECTION_IPC.resultCommand, DONE)
    expect(vi.getTimerCount()).toBe(0)
    windows.hideAll()
    windows.showResult(400, 300, 200, 300)
    expect(panel.open).toHaveBeenCalledOnce()
    windows.close()
  })
})

describe('toolbar first paint', () => {
  it('replays language and gesture independently and fits a wider toolbar at the display edge', () => {
    const { controller, created } = popups()
    controller.setLocale('en-US')
    expect(created).toHaveLength(0)
    controller.showToolbar(1915, 220, 240, 7)
    const toolbar = created[0]!
    expect(decodeURIComponent(toolbar.loadURL.mock.calls[0]![0])).toContain('Translate')
    expect(toolbar.setBounds).toHaveBeenLastCalledWith({ x: 1698, y: 178, width: 222, height: 42 })
    controller.sendResultCommand(DONE)
    controller.showResult(1915, 240, 220, 300)
    const result = created[1]!
    controller.setLocale('zh-CN')
    expect(toolbar.setBounds).toHaveBeenLastCalledWith({ x: 1730, y: 178, width: 190, height: 42 })
    expect(toolbar.showInactive).not.toHaveBeenCalled()
    for (const window of created) {
      window.webContents.send.mockClear()
      window.webContents.emit('did-finish-load')
      expect(window.webContents.send).toHaveBeenNthCalledWith(1, TEXT_SELECTION_IPC.locale, expect.objectContaining({ locale: 'zh-CN' }))
    }
    expect(toolbar.webContents.send).toHaveBeenLastCalledWith(TEXT_SELECTION_IPC.toolbarSelection, 7)
    expect(result.webContents.send).toHaveBeenLastCalledWith(TEXT_SELECTION_IPC.resultCommand, DONE)
    toolbar.emit('ready-to-show')
    controller.setLocale('en-US')
    expect(toolbar.showInactive).toHaveBeenCalledOnce()
    expect(toolbar.setBounds).toHaveBeenLastCalledWith({ x: 1698, y: 178, width: 222, height: 42 })
    expect(result.moveTop).toHaveBeenCalledOnce()
    expect(result.setBounds).toHaveBeenCalledOnce()
    expect(created).toHaveLength(2)
    controller.hideAll()
    controller.setLocale('zh-CN')
    expect(toolbar.showInactive).toHaveBeenCalledOnce()
    expect(result.showInactive).toHaveBeenCalledOnce()
  })

  it('waits for the first frame at the latest location, then reuses the window immediately', () => {
    const { controller, created } = popups()
    controller.showToolbar(400, 200, 300, 3)
    const window = created[0]!
    expect(window.setAlwaysOnTop).toHaveBeenCalledExactlyOnceWith(true, 'screen-saver')
    expect(window.once).toHaveBeenCalledBefore(window.loadURL)
    window.webContents.emit('did-finish-load')
    controller.showToolbar(600, 250, 400, 4)
    expect(window.setBounds).toHaveBeenLastCalledWith({ x: 505, y: 208, width: 190, height: 42 })
    expect(window.showInactive).not.toHaveBeenCalled()
    expect(window.moveTop).not.toHaveBeenCalled()
    window.emit('ready-to-show')
    window.emit('ready-to-show')
    expect(window.showInactive).toHaveBeenCalledOnce()
    expect(window.moveTop).not.toHaveBeenCalled()
    controller.hideToolbar()
    controller.showToolbar(500, 100, 300, 5)
    expect(window.showInactive).toHaveBeenCalledTimes(2)
    expect(window.moveTop).not.toHaveBeenCalled()
    expect(window.setAlwaysOnTop).toHaveBeenCalledOnce()
    expect(window.loadURL).toHaveBeenCalledOnce()
    expect(created).toHaveLength(1)
  })

  it.each(['hideToolbar', 'hideAll', 'close'] as const)('cancels a pending toolbar on %s', (action) => {
    const { controller, created } = popups()
    controller.showToolbar(400, 200, 300, 6)
    const window = created[0]!
    controller[action]()
    window.emit('ready-to-show')
    expect(window.showInactive).not.toHaveBeenCalled()
    expect(window.moveTop).not.toHaveBeenCalled()
    controller.showToolbar(500, 200, 300, 7)
    if (action === 'close') {
      expect(created[1]!.showInactive).not.toHaveBeenCalled()
      created[1]!.emit('ready-to-show')
    }
    expect(created.at(-1)!.showInactive).toHaveBeenCalledOnce()
  })

  it('retries with a fresh window after the first toolbar page fails to load', () => {
    const { controller, created } = popups()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      controller.showToolbar(400, 200, 300, 8)
      created[0]!.webContents.emit('did-fail-load', {}, -2, 'failed', 'data:', true)
      created[0]!.emit('ready-to-show')
      expect(created[0]!.showInactive).not.toHaveBeenCalled()
      controller.showToolbar(500, 100, 300, 9)
      created[1]!.emit('ready-to-show')
      expect(created[1]!.showInactive).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
  })
})

describe('openTextSelectionWindows destroyed-window recreation', () => {
  it('recreates the result window the page closed and keeps delivering commands', () => {
    const { controller, created, titles } = popups()
    controller.showResult(400, 200, 100, 300)
    expect(titles).toEqual(['text-selection-result'])
    expect(created[0]!.showInactive).toHaveBeenCalledOnce()
    expect(created[0]!.moveTop).toHaveBeenCalledOnce()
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
    controller.showToolbar(400, 200, 300, 10)
    expect(titles).toEqual(['text-selection-toolbar'])
    // The zh toolbar fits its button row — no dead space after the close icon.
    expect(created[0]!.setBounds).toHaveBeenCalledWith(expect.objectContaining({ width: 190 }))
    created[0]!.isDestroyed.mockReturnValue(true)
    controller.showToolbar(400, 200, 300, 11)
    expect(titles).toEqual(['text-selection-toolbar', 'text-selection-toolbar'])
    created[0]!.emit('ready-to-show')
    expect(created[0]!.showInactive).not.toHaveBeenCalled()
    expect(created[1]!.showInactive).not.toHaveBeenCalled()
    created[1]!.emit('ready-to-show')
    expect(created[1]!.showInactive).toHaveBeenCalledOnce()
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
    created[0]!.isVisible.mockReturnValue(true)
    created[0]!.getBounds.mockReturnValue({ x: 500, y: 500, width: 463, height: 400 })
    created[0]!.emit('moved')
    controller.showResult(1000, 600, 100, 300)
    expect(created[0]!.setBounds).toHaveBeenLastCalledWith({ x: 500, y: 500, width: 463, height: 400 })
    // Dismissal forgets the drag: the next show re-anchors to the selection.
    controller.hideAll()
    controller.showResult(1000, 600, 100, 300)
    expect(created[0]!.setBounds).toHaveBeenLastCalledWith({ x: 769, y: 608, width: 463, height: 300 })
  })
})
