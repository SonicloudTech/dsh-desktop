import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindowConstructorOptions } from 'electron'
import type { TextSelectionFeature } from '../src/text-selection/index.ts'
import { VK, type SelectionPointer, type WinInputApi } from '../src/text-selection/win-input-api.ts'
import { TEXT_SELECTION_IPC } from '../src/text-selection/text-selection-api.ts'
import { windowFixture } from './text-selection-window-fixture.ts'

const host = vi.hoisted(() => ({
  handle: vi.fn(), removeHandler: vi.fn(), point: { x: 0, y: 0 },
  read: vi.fn(async () => []),
  load: vi.fn<() => Promise<WinInputApi>>(),
  createWindow: vi.fn<(options: BrowserWindowConstructorOptions) => ReturnType<typeof windowFixture>>(),
  openResult: vi.fn<typeof import('../src/text-selection/mac-result.ts').openMacResult>(),
}))
vi.mock('../src/text-selection/mac-result.ts', () => ({ openMacResult: host.openResult }))
vi.mock('electron', () => ({
  ipcMain: host,
  BrowserWindow: function (options: BrowserWindowConstructorOptions) { return host.createWindow(options) },
  screen: { getCursorScreenPoint: () => host.point },
  clipboard: { read: host.read, readText: async () => '' },
}))
vi.mock('../src/text-selection/win-input-api.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/text-selection/win-input-api.ts')>(), loadWinInputApi: host.load,
}))
vi.mock('../src/text-selection/mac-input-api.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/text-selection/mac-input-api.ts')>(), loadMacInputApi: host.load,
}))

describe.each(['win32', 'darwin'])('selection polling on %s', (platform) => {
  const keys = new Set<number>()
  const api = {
    isKeyDown: vi.fn((vk: number) => keys.has(vk)),
    foregroundClassName: vi.fn(() => 'Browser'),
    sendCopyShortcut: vi.fn(() => false),
    clipboardSequence: vi.fn(() => 1),
    systemLocale: () => 'en-US',
  }
  const options = { translate: async () => 'answer', uiLocale: 'en' } as const
  let feature: TextSelectionFeature
  const tick = async (ms = 30): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }
  const drag = async (): Promise<void> => {
    host.point.x = 0
    keys.add(VK.lbutton)
    await tick()
    host.point.x = 100
    keys.delete(VK.lbutton)
    await tick()
  }
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.clearAllMocks()
    host.createWindow.mockReset().mockImplementation(windowFixture)
    host.openResult.mockReset().mockImplementation(() => { throw new Error('native panel unavailable') })
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    keys.clear()
    host.point.x = 0
    api.clipboardSequence.mockReturnValue(1)
    api.foregroundClassName.mockReturnValue('Browser')
  })
  afterEach(() => {
    feature?.stop()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('preloads the Electron fallback only on macOS while signed in and enabled', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const translate = vi.fn(options.translate)
    const first = windowFixture()
    const second = windowFixture()
    host.createWindow.mockReturnValueOnce(first).mockReturnValueOnce(second)
    feature = startTextSelection({ ...options, api, translate })
    feature.updateGate({ enabled: true, signedIn: false })
    feature.updateGate({ enabled: false, signedIn: true })
    expect(host.createWindow).not.toHaveBeenCalled()
    feature.updateGate({ enabled: true })
    feature.updateGate({ enabled: true, signedIn: true })
    await tick(180)
    expect(host.read).not.toHaveBeenCalled()
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    expect(translate).not.toHaveBeenCalled()
    if (platform === 'win32') {
      expect(host.createWindow).not.toHaveBeenCalled()
      expect(host.openResult).not.toHaveBeenCalled()
      return
    }
    expect(host.createWindow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: 'text-selection-result', show: false, focusable: false,
    }))
    expect(first.loadURL).toHaveBeenCalledOnce()
    first.webContents.emit('did-finish-load')
    first.emit('ready-to-show')
    expect(first.showInactive).not.toHaveBeenCalled()
    expect(first.moveTop).not.toHaveBeenCalled()
    expect(first.webContents.send).not.toHaveBeenCalled()
    feature.updateGate({ enabled: false })
    expect(first.destroy).toHaveBeenCalledOnce()
    feature.updateGate({ enabled: true })
    expect(second.loadURL).toHaveBeenCalledOnce()
    feature.updateGate({ signedIn: false })
    expect(second.destroy).toHaveBeenCalledOnce()
    second.webContents.emit('did-finish-load')
    expect(second.showInactive).not.toHaveBeenCalled()
  })

  if (platform === 'darwin') it('preloads a native result once per login and closes it on stop', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const panel = {
      sendCommand: vi.fn(), showAt: vi.fn(), hide: vi.fn(), close: vi.fn(),
      visible: () => false, containsPoint: () => false,
    }
    host.openResult.mockReturnValue(panel)
    const translate = vi.fn(options.translate)
    feature = startTextSelection({ ...options, api, translate })
    feature.updateGate({ enabled: true })
    expect(host.openResult).not.toHaveBeenCalled()
    feature.updateGate({ signedIn: true })
    feature.updateGate({ signedIn: true, autoTranslate: true })
    await tick(180)
    expect(host.openResult).toHaveBeenCalledOnce()
    expect(host.createWindow).not.toHaveBeenCalled()
    expect(panel.showAt).not.toHaveBeenCalled()
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    expect(translate).not.toHaveBeenCalled()
    feature.setLocale('zh-CN')
    expect(panel.sendCommand).toHaveBeenCalledWith(TEXT_SELECTION_IPC.locale, expect.objectContaining({ locale: 'zh-CN' }))
    feature.updateGate({ signedIn: false })
    expect(panel.close).toHaveBeenCalledOnce()
    feature.updateGate({ signedIn: true })
    expect(host.openResult).toHaveBeenCalledTimes(2)
    feature.stop()
    expect(panel.close).toHaveBeenCalledTimes(2)
  })

  if (platform === 'darwin') it('keeps polling when creating the hidden result fails', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    host.createWindow.mockImplementationOnce(() => { throw new Error('window unavailable') })
    feature = startTextSelection({ ...options, api })
    feature.updateGate({ enabled: true, signedIn: true })
    feature.updateGate({ enabled: true })
    expect(host.createWindow).toHaveBeenCalledOnce()
    await drag()
    await tick(150)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })

  it.each(['enabled', 'signedIn'] as const)('stops native reads while %s is false and baselines held buttons', async (field) => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    feature = startTextSelection({ ...options, api })
    await tick(120)
    expect(api.isKeyDown).not.toHaveBeenCalled()
    feature.updateGate({ enabled: true, signedIn: true })
    const reads = api.isKeyDown.mock.calls.length
    expect(reads).toBeGreaterThan(0)
    feature.updateGate({ enabled: true, signedIn: true })
    await tick()
    expect(api.isKeyDown).toHaveBeenCalledTimes(2 * reads)
    keys.add(VK.lbutton)
    await tick()
    feature.updateGate({ [field]: false })
    expect(vi.getTimerCount()).toBe(0)
    api.isKeyDown.mockClear()
    await tick(200)
    expect(api.isKeyDown).not.toHaveBeenCalled()
    feature.updateGate({ [field]: true })
    host.point.x = 100
    await tick()
    keys.delete(VK.lbutton)
    await tick(240)
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    await drag()
    await tick(150)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
    feature.stop()
    feature.stop()
    feature.updateGate({ enabled: true, signedIn: true })
    expect(vi.getTimerCount()).toBe(0)
    expect(host.removeHandler).toHaveBeenCalledExactlyOnceWith(TEXT_SELECTION_IPC.action)
  })

  it.each(['disable', 'stop'])('honors %s while native symbols are loading', async (action) => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const loading = Promise.withResolvers<WinInputApi>()
    host.load.mockReturnValueOnce(loading.promise)
    feature = startTextSelection(options)
    feature.updateGate({ enabled: true, signedIn: true })
    if (action === 'disable') feature.updateGate({ enabled: false })
    else feature.stop()
    loading.resolve(api)
    await tick(150)
    expect(host.createWindow).not.toHaveBeenCalled()
    expect(api.isKeyDown).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    feature.updateGate({ enabled: true })
    expect(vi.getTimerCount()).toBe(action === 'stop' ? 0 : 1)
    expect(host.createWindow).toHaveBeenCalledTimes(action === 'disable' && platform === 'darwin' ? 1 : 0)
  })

  it('yields to copy, cut and paste, including a shortcut between two polling ticks', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    feature = startTextSelection({ ...options, api })
    feature.updateGate({ enabled: true, signedIn: true })
    const modifier = platform === 'darwin' ? VK.lwin : VK.control
    for (const key of [0x43, 0x58, 0x56, ...(platform === 'win32' ? [0x2d] : [])]) {
      await drag()
      keys.add(modifier)
      keys.add(key)
      await tick()
      keys.clear()
      await tick(180)
      expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    }
    await drag()
    api.clipboardSequence.mockReturnValue(2)
    await tick(180)
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    await drag()
    keys.add(modifier)
    await tick(180)
    keys.clear()
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    await drag()
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })

  it('skips copying on double-click and captures the next drag', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    feature = startTextSelection({ ...options, api })
    feature.updateGate({ enabled: true, signedIn: true })
    for (let click = 0; click < 2; click++) {
      keys.add(VK.lbutton)
      await tick()
      keys.delete(VK.lbutton)
      await tick()
    }
    await tick(180)
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    await drag()
    await tick(150)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })

  it('checks the platform exclusion list again just before sending copy', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    feature = startTextSelection({ ...options, api })
    feature.updateGate({ enabled: true, signedIn: true })
    await drag()
    api.foregroundClassName.mockReturnValue(platform === 'darwin' ? 'Finder' : 'ConsoleWindowClass')
    await tick(150)
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    await drag()
    expect(vi.getTimerCount()).toBe(1)
  })

  if (platform === 'win32') it.each([
    ['wechat', 'Qt51514QWindowIcon'], ['wps', 'EXCEL7'],
  ] as const)('checks %s controls at both edges and after clipboard backup', async (app, control) => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const selectionPointer = vi.fn<() => SelectionPointer | null>()
    feature = startTextSelection({ ...options, api: { ...api, selectionPointer } })
    feature.updateGate({ enabled: true, signedIn: true, autoTranslate: true })
    await tick(180)
    expect(selectionPointer).not.toHaveBeenCalled()
    api.foregroundClassName.mockReturnValue(app === 'wechat' ? control : 'XLMAIN')
    const text = { app, control, rootWindow: 1, textCursor: true, isCurrent: () => true }
    const object = { ...text, textCursor: false }
    for (const [press, release] of [[object, text], [object, object], [text, { ...text, control: null }]] as const) {
      selectionPointer.mockReturnValueOnce(press).mockReturnValueOnce(release)
      await drag()
      await tick(180)
      expect(host.read).not.toHaveBeenCalled()
      expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    }
    const isCurrent = vi.fn(() => false)
    selectionPointer.mockReturnValueOnce(text).mockReturnValueOnce({ ...text, textCursor: app === 'wps', isCurrent })
    await drag()
    await tick(180)
    expect(host.read).toHaveBeenCalledBefore(isCurrent)
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    selectionPointer.mockReturnValue(text)
    await drag()
    selectionPointer.mockReturnValue(object)
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })

  if (platform === 'win32') it('allows a WeChat text drag past the last character only in its original window', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const selectionPointer = vi.fn<() => SelectionPointer | null>()
    feature = startTextSelection({ ...options, api: { ...api, selectionPointer } })
    feature.updateGate({ enabled: true, signedIn: true })
    const text: SelectionPointer = {
      app: 'wechat', rootWindow: 1, control: 'Qt51514QWindowIcon', textCursor: true, isCurrent: () => true,
    }
    const blank = { ...text, textCursor: false }
    api.foregroundClassName.mockReturnValue('Qt51514QWindowIcon')
    for (const release of [null, { ...blank, rootWindow: 2 }, { ...text, rootWindow: 2 }]) {
      selectionPointer.mockReturnValueOnce(text).mockReturnValueOnce(release)
      await drag()
      await tick(180)
    }
    expect(host.read).not.toHaveBeenCalled()
    selectionPointer.mockReturnValueOnce(text).mockReturnValueOnce(blank)
    await drag()
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
    selectionPointer.mockReturnValueOnce(blank).mockReturnValueOnce(text)
    await drag()
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })

  if (platform === 'win32') it('allows the WPS formula editor and unrelated Qt applications', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const selectionPointer = vi.fn<() => SelectionPointer | null>()
    feature = startTextSelection({ ...options, api: { ...api, selectionPointer } })
    feature.updateGate({ enabled: true, signedIn: true })
    api.foregroundClassName.mockReturnValue('XLMAIN')
    const grid: SelectionPointer = {
      app: 'wps', rootWindow: 2, control: 'EXCEL7', textCursor: false, isCurrent: () => true,
    }
    selectionPointer.mockReturnValueOnce({ ...grid, textCursor: true }).mockReturnValueOnce(grid)
    await drag()
    await tick(180)
    expect(host.read).not.toHaveBeenCalled()
    selectionPointer.mockReturnValue({ ...grid, control: 'EXCEL<' })
    await drag()
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
    selectionPointer.mockReturnValue(null)
    api.foregroundClassName.mockReturnValue('Qt51514QWindowIcon')
    await drag()
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledTimes(2)
  })

  if (platform === 'darwin') it.each(['com.tencent.xinWeChat', 'com.kingsoft.wpsoffice.mac'])(
    'allows only text presses in the same %s window through the delayed copy', async (owner) => {
      const { startTextSelection } = await import('../src/text-selection/index.ts')
      const { macSelectionPointer } = await import('../src/text-selection/mac-input-api.ts')
      const textCursor = vi.fn(() => 0)
      const windowAt = vi.fn((_pid: number, _x: number, _y: number) => 41)
      const selectionPointer = macSelectionPointer(() => 55, () => ({ textCursor, windowAt }))
      feature = startTextSelection({ ...options, api: { ...api, selectionPointer } })
      feature.updateGate({ enabled: true, signedIn: true, autoTranslate: true })
      api.foregroundClassName.mockReturnValue(owner)

      // An image or grid press cannot turn into a selection by ending on text.
      await drag()
      textCursor.mockReturnValue(1)
      await tick(180)
      expect(textCursor).toHaveBeenCalledOnce()
      expect(host.read).not.toHaveBeenCalled()
      expect(api.sendCopyShortcut).not.toHaveBeenCalled()

      windowAt.mockReturnValueOnce(42)
      await drag()
      await tick(180)
      expect(host.read).not.toHaveBeenCalled()
      await drag()
      windowAt.mockReturnValue(42)
      await tick(180)
      expect(api.sendCopyShortcut).not.toHaveBeenCalled()

      // Press in text, release beyond the last character, move away during the delay.
      textCursor.mockReturnValueOnce(1).mockReturnValue(0)
      await drag()
      host.point.x = 750
      await tick(180)
      expect(windowAt).toHaveBeenLastCalledWith(55, 100, host.point.y)
      expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
      expect(textCursor).toHaveBeenCalledTimes(4)
    },
  )

  if (platform === 'darwin') it('rejects crossing into or out of a guarded Mac window', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    const { macSelectionPointer } = await import('../src/text-selection/mac-input-api.ts')
    const selectionPointer = macSelectionPointer(() => 5, () => ({ textCursor: () => 1, windowAt: () => 11 }))
    feature = startTextSelection({ ...options, api: { ...api, selectionPointer } })
    feature.updateGate({ enabled: true, signedIn: true })
    for (const [from, to] of [['WeChat', 'Browser'], ['Browser', 'WeChat'], ['WeChat', 'wpsoffice']] as const) {
      api.foregroundClassName.mockReturnValueOnce(from).mockReturnValue(to)
      await drag()
      await tick(180)
    }
    expect(host.read).not.toHaveBeenCalled()
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
  })

  if (platform === 'darwin') it('skips Finder file drags across system languages', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    feature = startTextSelection({ ...options, api })
    feature.updateGate({ enabled: true, signedIn: true })
    for (const owner of ['com.apple.finder', '访达', '訪達', 'Finder']) {
      api.foregroundClassName.mockReturnValue(owner)
      await drag()
      await tick(180)
    }
    expect(host.read).not.toHaveBeenCalled()
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    api.foregroundClassName.mockReturnValue('com.apple.TextEdit')
    await drag()
    await tick(180)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })

  it('cancels delayed captures and held presses on outside clicks, typing, Escape or voice', async () => {
    const { startTextSelection } = await import('../src/text-selection/index.ts')
    feature = startTextSelection({ ...options, api })
    feature.updateGate({ enabled: true, signedIn: true })
    for (const key of [VK.lbutton, VK.rbutton, VK.escape, VK.back, VK.delete, VK.space, VK.return, VK.tab, 0x41]) {
      await drag()
      keys.add(key)
      await tick()
      keys.delete(key)
      await tick(180)
      expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    }
    await drag()
    feature.voiceSessionStarted()
    await tick(180)
    expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    for (const key of [VK.rbutton, VK.escape, VK.back, 0x41, 'voice'] as const) {
      host.point.x = 0
      keys.add(VK.lbutton)
      await tick()
      if (key === 'voice') feature.voiceSessionStarted()
      else keys.add(key)
      await tick()
      host.point.x = 100
      keys.clear()
      await tick(220)
      expect(api.sendCopyShortcut).not.toHaveBeenCalled()
    }
    await drag()
    await tick(150)
    expect(api.sendCopyShortcut).toHaveBeenCalledOnce()
  })
})
