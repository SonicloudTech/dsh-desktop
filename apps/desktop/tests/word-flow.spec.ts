import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { startWordFlow } from '../src/word-flow.ts'
import type { WordFlow, WordFlowDeps } from '../src/word-flow.ts'
import type { WordWindow } from '../src/word-window.ts'
import { en } from '../src/locale.ts'

// Hoisted above the electron import the module under test evaluates; a tiny
// self-contained emitter because node:events is not initialized yet there.
const appEvents = vi.hoisted(() => {
  const listeners = new Map<string, Array<(event: unknown) => void>>()
  return {
    on(name: string, listener: (event: unknown) => void): void {
      const list = listeners.get(name)
      if (list === undefined) listeners.set(name, [listener])
      else list.push(listener)
    },
    removeAllListeners(): void { listeners.clear() },
    emit(name: string, event: unknown): void { for (const listener of listeners.get(name) ?? []) listener(event) },
  }
})
vi.mock('electron', () => ({
  app: {
    on: (name: string, listener: (event: unknown) => void) => { appEvents.on(name, listener) },
  },
  dialog: {},
  Notification: {},
  shell: {},
}))

beforeEach(() => { appEvents.removeAllListeners() })
afterEach(() => { vi.clearAllMocks() })

function harness(): {
  flow: WordFlow
  window: { update: ReturnType<typeof vi.fn>; hide: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }
  actions: { open: () => void; folder: () => void; dismiss: () => void }
  notify: ReturnType<typeof vi.fn>
  confirmQuit: ReturnType<typeof vi.fn>
  fs: { made: string[]; copied: Array<[string, string]>; removed: string[]; existing: Set<string> }
  paths: { opened: string[]; revealed: string[] }
} {
  const window = {
    update: vi.fn(),
    hide: vi.fn(),
    close: vi.fn(),
    onActions: vi.fn(),
  }
  const actions = { open: vi.fn(), folder: vi.fn(), dismiss: vi.fn() }
  window.onActions.mockImplementation((handlers: { open: () => void; folder: () => void; dismiss: () => void }) => {
    actions.open.mockImplementation(handlers.open)
    actions.folder.mockImplementation(handlers.folder)
    actions.dismiss.mockImplementation(handlers.dismiss)
  })
  const notify = vi.fn()
  const confirmQuit = vi.fn(() => true)
  const fs = { made: [] as string[], copied: [] as Array<[string, string]>, removed: [] as string[], existing: new Set<string>(['C:/existing/other.docx']) }
  const paths = { opened: [] as string[], revealed: [] as string[] }
  const deps: WordFlowDeps = {
    messages: () => en,
    openWindow: () => window as unknown as WordWindow,
    notify,
    confirmQuit,
    makeDir: async (path: string) => { fs.made.push(path) },
    copy: async (from: string, to: string) => { fs.copied.push([from, to]) },
    remove: async (path: string) => { fs.removed.push(path) },
    fileExists: async (path: string) => fs.existing.has(path),
    openPath: (path: string) => { paths.opened.push(path) },
    revealPath: (path: string) => { paths.revealed.push(path) },
  }
  return { flow: startWordFlow(deps), window, actions, notify, confirmQuit, fs, paths }
}

describe('startWordFlow', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows the converting card and guards quitting while in flight', () => {
    const h = harness()
    h.flow.onWord({ phase: 'converting' })
    expect(h.window.update).toHaveBeenCalledWith(expect.objectContaining({ phase: 'converting', title: en.wordConvertingTitle, actions: false }))
    expect(h.flow.isConverting()).toBe(true)
    let prevented = false
    appEvents.emit('before-quit', { preventDefault: () => { prevented = true } })
    expect(prevented).toBe(false)
    h.flow.onWord({ phase: 'failed' })
    expect(h.flow.isConverting()).toBe(false)
  })

  it('blocks quitting until the user confirms, and releases after', () => {
    const h = harness()
    h.confirmQuit.mockReturnValue(false)
    h.flow.onWord({ phase: 'converting' })
    const quitBlocked = (): boolean => {
      let prevented = false
      appEvents.emit('before-quit', { preventDefault: () => { prevented = true } })
      return prevented
    }
    expect(quitBlocked()).toBe(true)
    h.confirmQuit.mockReturnValue(true)
    expect(quitBlocked()).toBe(false)
  })

  it('auto-saves the delivered document and retires the card into a notification', async () => {
    const h = harness()
    const saveDir = 'C:/Users/u/Downloads/DSH截图文档'
    const destination = join(saveDir, 'result.docx')
    h.flow.onWord({ phase: 'converting' })
    h.flow.onWord({ phase: 'done', path: 'C:/tmp/dsh-word-1-result.docx', filename: 'result.docx', saveDir })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.fs.made).toEqual([saveDir])
    expect(h.fs.copied).toEqual([['C:/tmp/dsh-word-1-result.docx', destination]])
    expect(h.fs.removed).toEqual(['C:/tmp/dsh-word-1-result.docx'])
    expect(h.window.update).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'done', actions: true }))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(h.window.hide).toHaveBeenCalledTimes(1)
    expect(h.notify).toHaveBeenCalledWith(en.wordDoneTitle, expect.stringContaining('result.docx'), destination)
  })

  it('suffixed the destination when the delivered name already exists', async () => {
    const h = harness()
    const saveDir = 'C:/Users/u/Downloads/DSH截图文档'
    h.fs.existing.add(join(saveDir, 'result.docx'))
    h.flow.onWord({ phase: 'done', path: 'C:/tmp/t.docx', filename: 'result.docx', saveDir })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.fs.copied).toEqual([['C:/tmp/t.docx', join(saveDir, 'result (1).docx')]])
  })

  it('acts on the saved file through the card buttons', async () => {
    const h = harness()
    h.flow.onWord({ phase: 'done', path: 'C:/tmp/t.docx', filename: 'r.docx', saveDir: 'C:/dest' })
    await vi.advanceTimersByTimeAsync(0)
    h.actions.open()
    h.actions.folder()
    expect(h.paths.opened).toEqual([join('C:/dest', 'r.docx')])
    expect(h.paths.revealed).toEqual([join('C:/dest', 'r.docx')])
    // Dismiss cancels the settle timer: no notification follows.
    h.actions.dismiss()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(h.notify).not.toHaveBeenCalled()
  })

  it('shows the failure card and notifies without buttons', async () => {
    const h = harness()
    h.flow.onWord({ phase: 'failed', code: 'convert_failed' })
    expect(h.window.update).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'failed', actions: false }))
    await vi.advanceTimersByTimeAsync(6_000)
    expect(h.window.hide).toHaveBeenCalledTimes(1)
    expect(h.notify).toHaveBeenCalledWith(en.wordFailedTitle, en.wordFailedDetail, undefined)
  })

  it('surfaces host notices as toasts', () => {
    const h = harness()
    h.flow.onNotice('signin-required')
    expect(h.notify).toHaveBeenCalledWith(en.noticeSigninRequired, '', undefined)
  })

  it('presents the Screen Recording guide once per rate window', () => {
    const guide = vi.fn()
    const notify = vi.fn()
    const windowStub = { update: vi.fn(), hide: vi.fn(), close: vi.fn(), onActions: vi.fn() }
    const flow = startWordFlow({
      messages: () => en,
      openWindow: () => windowStub as unknown as WordWindow,
      notify,
      showScreenPermissionGuide: guide,
    })
    flow.onNotice('screen-permission-required')
    flow.onNotice('screen-permission-required')
    expect(guide).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + 6 * 60_000)
    flow.onNotice('screen-permission-required')
    expect(guide).toHaveBeenCalledTimes(2)
  })
})
