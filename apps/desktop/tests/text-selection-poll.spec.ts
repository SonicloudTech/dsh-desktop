import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TextSelectionFeature } from '../src/text-selection/index.ts'
import { VK, type WinInputApi } from '../src/text-selection/win-input-api.ts'
import { TEXT_SELECTION_IPC } from '../src/text-selection/text-selection-api.ts'

const host = vi.hoisted(() => ({
  handle: vi.fn(), removeHandler: vi.fn(), point: { x: 0, y: 0 },
  load: vi.fn<() => Promise<WinInputApi>>(),
}))
vi.mock('electron', () => ({
  ipcMain: host,
  screen: { getCursorScreenPoint: () => host.point },
  clipboard: { read: async () => [], readText: async () => '' },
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
    clipboardSequence: () => 1,
    systemLocale: () => 'en-US',
  }
  const options = { translate: async () => 'answer', uiLocale: 'en-US' }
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
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    keys.clear()
    host.point.x = 0
    api.foregroundClassName.mockReturnValue('Browser')
  })
  afterEach(() => {
    feature?.stop()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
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
    expect(api.isKeyDown).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    feature.updateGate({ enabled: true })
    expect(vi.getTimerCount()).toBe(action === 'stop' ? 0 : 1)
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
