import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const clipboard = vi.hoisted(() => ({ written: [] as string[], text: '' }))
vi.mock('electron', () => ({
  clipboard: {
    readText: () => Promise.resolve(clipboard.text),
    writeText: (text: string) => { clipboard.written.push(text); return Promise.resolve() },
    read: () => Promise.resolve([]),
    write: () => Promise.resolve(),
    has: () => Promise.resolve(false),
  },
  ClipboardItem: function ClipboardItem(_entries: unknown) {},
  screen: { getCursorScreenPoint: () => ({ x: 100, y: 200 }) },
}))

import { createSelectionDetector } from '../src/text-selection/detector.ts'
import { createTextSelectionOrchestrator } from '../src/text-selection/orchestrator.ts'
import type { TextSelectionResultCommand } from '../src/text-selection/text-selection-api.ts'
import type { TextSelectionWindows } from '../src/text-selection/popup-windows.ts'

interface WindowsSpy extends TextSelectionWindows {
  shown: { x: number; y: number }[]
  hidden: number
  toolbarHides: number
  commands: TextSelectionResultCommand[]
  closed: number
  anchorResets: number
  /** Test-set result-window visibility flag. */
  resultUp: boolean
}

function windowsSpy(): WindowsSpy {
  const spy: WindowsSpy = {
    shown: [],
    hidden: 0,
    toolbarHides: 0,
    commands: [],
    closed: 0,
    anchorResets: 0,
    resultUp: false,
    get toolbar() { return spy as never },
    get result() { return spy as never },
    sendResultCommand(command) { spy.commands.push(command) },
    hideToolbar: () => { spy.toolbarHides += 1 },
    showToolbar(x, y) { spy.shown.push({ x, y }) },
    showResult() { spy.shown.push({ x: -1, y: -1 }) },
    resultVisible: () => spy.resultUp,
    resetResultAnchor() { spy.anchorResets += 1 },
    hideAll() { spy.hidden += 1 },
    // Toolbar visibility: shows minus either dismissal kind (hideAll hides
    // both windows); the result window tracks its own flag.
    anyVisible() {
      const toolbarShows = spy.shown.filter(entry => entry.x !== -1).length
      return toolbarShows > spy.toolbarHides + spy.hidden || spy.resultUp
    },
    containsPoint: () => false,
    close() { spy.closed += 1 },
  }
  return spy
}

function apiFixture() {
  let writes = 0
  return {
    clipboardSequence: () => 5 + writes * 4,
    sendCopyShortcut: () => { writes += 1; return true },
    foregroundClassName: () => 'Chrome_WidgetWin_1',
  }
}

function build(text: string, translate: (t: string, f: string, to: string) => Promise<string>,
  systemLanguage: () => 'zh' | 'en' | null = () => 'zh',
  captureWait: () => Promise<void> = () => Promise.resolve(),
  writeText: (text: string) => void | Promise<void> = (t) => { clipboard.written.push(t) }) {
  clipboard.text = text
  const windows = windowsSpy()
  const api = apiFixture()
  const detector = createSelectionDetector()
  const orchestrator = createTextSelectionOrchestrator({
    windows,
    detector,
    api,
    translate,
    systemLanguage,
    locale: 'zh-CN',
    writeText,
    captureDelayMs: 0,
    captureWait,
  })
  orchestrator.updateGate({ enabled: true, signedIn: true })
  return { orchestrator, windows, api, detector }
}

async function captureFlush(): Promise<void> { await vi.advanceTimersByTimeAsync(0) }

describe('createTextSelectionOrchestrator', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clipboard.written.length = 0
  })
  afterEach(() => { vi.useRealTimers() })

  describe.each(['enabled', 'signedIn'] as const)('when %s becomes false', (field) => {
    it('cancels the delay and forgets the previous click even if immediately re-enabled', async () => {
      const translate = vi.fn(async () => 'answer')
      const { orchestrator, windows, api, detector } = build('old', translate)
      const copy = vi.spyOn(api, 'sendCopyShortcut')
      detector.onMouseDown(10, 10, true)
      detector.onMouseUp(10, 10, true, Date.now())
      orchestrator.updateGate({ autoTranslate: true })
      orchestrator.onSelectionUp(10, 10, 5, 5)
      orchestrator.updateGate({ [field]: false })
      orchestrator.updateGate({ [field]: true })
      await captureFlush()
      detector.onMouseDown(10, 10, true)
      expect(detector.onMouseUp(10, 10, true, Date.now()).action).toBe('none')
      expect(copy).not.toHaveBeenCalled()
      expect(translate).not.toHaveBeenCalled()
      expect(windows.shown).toEqual([])
    })

    it.each([true, false])('discards a capture already waiting for copy (autoTranslate=%s)', async (autoTranslate) => {
      const translate = vi.fn(async () => 'answer')
      const wait = Promise.withResolvers<undefined>()
      const { orchestrator, windows, api } = build('old', translate, undefined, () => wait.promise)
      const copy = vi.spyOn(api, 'sendCopyShortcut')
      orchestrator.updateGate({ autoTranslate })
      orchestrator.onSelectionUp(10, 10, 5, 5)
      await captureFlush()
      wait.resolve(undefined)
      orchestrator.updateGate({ [field]: false })
      orchestrator.updateGate({ [field]: true })
      await captureFlush()
      expect(copy).toHaveBeenCalledOnce()
      expect(translate).not.toHaveBeenCalled()
      expect(windows.shown).toEqual([])
      clipboard.text = 'new'
      orchestrator.onSelectionUp(20, 20, 5, 5)
      await captureFlush()
      if (!autoTranslate) orchestrator.onAction({ type: 'translate-click' })
      expect(translate).toHaveBeenCalledExactlyOnceWith('new', 'auto', 'zh')
    })

    it('destroys pinned pages once, ignores inactive actions and drops late responses', async () => {
      const reply = Promise.withResolvers<string>()
      const translate = vi.fn(() => reply.promise)
      const { orchestrator, windows } = build('old', translate)
      orchestrator.updateGate({ autoTranslate: true })
      orchestrator.onSelectionUp(10, 10, 5, 5)
      await captureFlush()
      orchestrator.onAction({ type: 'pin-toggle', pinned: true })
      expect(windows.commands.at(-1)?.pinned).toBe(true)
      const count = windows.commands.length
      orchestrator.updateGate({ [field]: false })
      orchestrator.updateGate({ [field]: false })
      orchestrator.onAction({ type: 'regenerate' })
      orchestrator.onAction({ type: 'copy-content', revision: windows.commands.at(-1)!.revision })
      expect(clipboard.written).toEqual([])
      expect(windows.closed).toBe(1)
      expect(translate).toHaveBeenCalledOnce()
      orchestrator.updateGate({ [field]: true })
      reply.resolve('late')
      await captureFlush()
      expect(windows.commands).toHaveLength(count)
      clipboard.text = 'new'
      orchestrator.onSelectionUp(20, 20, 5, 5)
      await captureFlush()
      expect(windows.commands.at(-1)).toMatchObject({ original: 'new', pinned: false })
    })
  })

  describe.each(['outside', 'escape', 'typing', 'voice'] as const)('interrupted by %s', (event) => {
    const cancel = (owner: ReturnType<typeof build>['orchestrator']): void => {
      switch (event) {
        case 'outside': owner.onOutsideDown(); return
        case 'escape': owner.onEsc(false); return
        case 'typing': owner.onEditKey(); return
        case 'voice': owner.onVoiceSessionStart(); return
      }
    }

    it('cancels before the first popup or shortcut', async () => {
      const { orchestrator, windows, api } = build('abandoned', async () => 'answer')
      const send = vi.spyOn(api, 'sendCopyShortcut')
      orchestrator.onSelectionUp(100, 40, 0, 0)
      cancel(orchestrator)
      await captureFlush()
      expect(send).not.toHaveBeenCalled()
      expect(windows.shown).toEqual([])
    })

    it('discards the active and queued captures without losing the pinned result', async () => {
      const wait = Promise.withResolvers<undefined>()
      const translate = vi.fn(async () => 'first answer')
      const { orchestrator, windows, api } = build('first', translate, undefined,
        () => clipboard.text === 'first' ? Promise.resolve() : wait.promise)
      orchestrator.updateGate({ autoTranslate: true })
      orchestrator.onSelectionUp(100, 40, 0, 0)
      await captureFlush()
      orchestrator.onAction({ type: 'pin-toggle', pinned: true })
      const send = vi.spyOn(api, 'sendCopyShortcut')
      clipboard.text = 'second'
      orchestrator.onSelectionUp(200, 40, 0, 0)
      await captureFlush()
      orchestrator.onSelectionUp(300, 40, 0, 0)
      await captureFlush()
      cancel(orchestrator)
      wait.resolve(undefined)
      await captureFlush()
      expect(send).toHaveBeenCalledOnce()
      expect(translate).toHaveBeenCalledOnce()
      expect(windows.hidden).toBe(0)
      expect(windows.commands.at(-1)).toMatchObject({ pinned: true, original: 'first' })
      orchestrator.onAction({ type: 'regenerate' })
      expect(translate).toHaveBeenLastCalledWith('first', 'auto', 'zh')
    })
  })

  it('keeps result actions on A and toolbar actions on B until B is translated', async () => {
    const translate = vi.fn(async (text: string) => text + ' answer')
    const { orchestrator, windows } = build('A', translate)
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    clipboard.text = 'B'
    orchestrator.onOutsideDown()
    orchestrator.onSelectionUp(30, 30, 25, 25)
    await captureFlush()
    const hides = windows.toolbarHides
    const revision = windows.commands.at(-1)!.revision
    await orchestrator.onAction({ type: 'copy-original', revision })
    await orchestrator.onAction({ type: 'copy-content', revision })
    orchestrator.onAction({ type: 'from-change', from: 'en' })
    orchestrator.onAction({ type: 'target-change', to: 'ja' })
    orchestrator.onAction({ type: 'regenerate' })
    await captureFlush()
    expect(translate.mock.calls.map(args => args[0])).toEqual(['A', 'A', 'A', 'A'])
    expect(translate).toHaveBeenLastCalledWith('A', 'en', 'ja')
    expect(windows.toolbarHides).toBe(hides)
    expect(windows.shown.filter(entry => entry.x === -1)).toHaveLength(1)
    expect(clipboard.written).toEqual(['A', 'A answer'])
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('B', 'auto', 'zh')
    expect(windows.commands.at(-1)).toMatchObject({ pinned: true, original: 'B', content: 'B answer' })
    expect(windows.anchorResets).toBe(0)
    await orchestrator.onAction({ type: 'copy-original', revision })
    expect(clipboard.written).toEqual(['A', 'A answer'])
  })

  it.each(['copy-click', 'toolbar-close', 'translate-click', 'automatic'] as const)('handles %s on B during pinned A', async (action) => {
    const first = Promise.withResolvers<string>()
    const { orchestrator, windows } = build('A', async text => text === 'A' ? first.promise : 'B answer')
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    clipboard.text = 'B'
    orchestrator.updateGate({ autoTranslate: action === 'automatic' })
    orchestrator.onSelectionUp(30, 30, 25, 25)
    await captureFlush()
    if (action !== 'automatic') await orchestrator.onAction({ type: action })
    first.resolve('A answer')
    await captureFlush()
    const expected = action === 'translate-click' || action === 'automatic' ? 'B' : 'A'
    expect(windows.commands.at(-1)).toMatchObject({ pinned: true, original: expected, content: expected + ' answer' })
    expect(windows.hidden).toBe(0)
    expect(clipboard.written).toEqual(action === 'copy-click' ? ['B'] : [])
  })

  it('copies only valid visible translations throughout retries, pin changes and failures', async () => {
    const retry = Promise.withResolvers<string>()
    const translate = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('answer').mockReturnValueOnce(retry.promise).mockRejectedValueOnce(new Error('retry failed'))
    const { orchestrator, windows } = build('hello', translate)
    const copy = () => orchestrator.onAction({ type: 'copy-content', revision: windows.commands.at(-1)!.revision })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    expect(copy()).toBeUndefined()
    await captureFlush()
    expect(copy()).toBeUndefined()
    expect(clipboard.written).toEqual([])
    orchestrator.onAction({ type: 'regenerate' })
    await captureFlush()
    orchestrator.onAction({ type: 'target-change', to: 'ja' })
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    expect(windows.commands.at(-1)).toMatchObject({ type: 'show-result', content: 'answer', contentLanguage: 'zh', to: 'ja' })
    expect(await copy()).toBe(true)
    orchestrator.onAction({ type: 'regenerate' })
    await captureFlush()
    retry.resolve('stale')
    await captureFlush()
    expect(windows.commands.at(-1)).toMatchObject({ content: 'answer', contentLanguage: 'zh', errorNote: 'retry failed' })
    expect(await copy()).toBe(true)
    expect(clipboard.written).toEqual(['answer', 'answer'])
  })

  it('waits for clipboard writes and reports rejection without confirming a copy', async () => {
    const write = Promise.withResolvers<undefined>()
    const { orchestrator, windows } = build('hello', async () => 'answer', undefined, undefined, () => write.promise)
    orchestrator.updateGate({ autoTranslate: true })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    const copied = orchestrator.onAction({ type: 'copy-content', revision: windows.commands.at(-1)!.revision })
    write.reject(new Error('busy'))
    await expect(copied).resolves.toBe(false)
  })

  it('only shows the newest gesture when another capture is still waiting', async () => {
    const wait = Promise.withResolvers<undefined>()
    const { orchestrator, windows } = build('text', async () => 'answer', undefined, () => wait.promise)
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onSelectionUp(80, 80, 70, 70)
    wait.resolve(undefined)
    await captureFlush()
    expect(windows.shown).toEqual([{ x: 80, y: 66 }])
  })

  it('captures, shows the toolbar, translates, and sends done', async () => {
    const { orchestrator, windows } = build('你好', (t, f, to) => Promise.resolve(`${f}>${to}:${t}`))
    orchestrator.onSelectionUp(300, 400, 290, 390)
    await captureFlush()
    // The toolbar parks above the selection: bottom at min(up, down) - 4.
    expect(windows.shown).toEqual([{ x: 300, y: 386 }])
    orchestrator.onAction({ type: 'translate-click' })
    expect(windows.toolbarHides).toBe(1)
    await captureFlush()
    expect(windows.commands.map(c => c.type)).toEqual(['show-result', 'done'])
    const done = windows.commands.at(-1)
    expect(done?.content).toBe('zh>en:你好')
    expect(done?.from).toBe('zh')
    expect(done?.to).toBe('en')
  })

  it('echoes the original with an error note when translation fails', async () => {
    const { orchestrator, windows } = build('hello', () => Promise.reject(new Error('认证错误')))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    const done = windows.commands.at(-1)
    expect(done?.content).toBe('hello')
    expect(done?.errorNote).toBe('认证错误')
  })

  it('fills the fallback note when the failure carries an empty message', async () => {
    const { orchestrator, windows } = build('hello', () => Promise.reject(new Error('')))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(windows.commands.at(-1)?.errorNote).toBe('翻译失败')
  })

  it('discards a stale translation after a new selection supersedes it', async () => {
    let release: ((value: string) => void) | undefined
    const { orchestrator, windows } = build('first', () => new Promise((resolve) => { release = resolve }))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    orchestrator.onSelectionUp(50, 50, 45, 45)
    await captureFlush()
    release?.('late-first')
    await captureFlush()
    expect(windows.commands.some(c => c.content === 'late-first')).toBe(false)
  })

  it('dismisses everything on outside click, escape, and edit key while unpinned', async () => {
    const { orchestrator, windows } = build('x', () => Promise.resolve('y'))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onOutsideDown()
    expect(windows.hidden).toBe(1)
    orchestrator.onSelectionUp(20, 20, 15, 15)
    await captureFlush()
    orchestrator.onEsc()
    expect(windows.hidden).toBe(2)
    orchestrator.onSelectionUp(30, 30, 25, 25)
    await captureFlush()
    orchestrator.onEditKey()
    expect(windows.hidden).toBe(3)
    orchestrator.onVoiceSessionStart()
    expect(windows.hidden).toBe(3)
  })

  it('keeps a pinned result window on an outside click, then resets with the display', async () => {
    const { orchestrator, windows } = build('你好', (t, f, to) => Promise.resolve(`${f}>${to}:${t}`))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    orchestrator.onOutsideDown()
    // The pinned reading surface survives; only the toolbar yields.
    expect(windows.hidden).toBe(0)
    expect(windows.toolbarHides).toBe(2)
    // The pending selection survives too: regenerate still re-translates.
    orchestrator.onAction({ type: 'regenerate' })
    await captureFlush()
    // The initial done, the pin's feedback resend, and the regenerated done.
    expect(windows.commands.filter(c => c.type === 'done')).toHaveLength(3)
    // A full dismissal ends the display: the pin dies with it.
    orchestrator.onEsc(true)
    expect(windows.hidden).toBe(1)
    orchestrator.onSelectionUp(20, 20, 15, 15)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(windows.commands.at(-1)).toMatchObject({ pinned: false })
    orchestrator.onOutsideDown()
    expect(windows.hidden).toBe(2)
  })

  it('keeps the pinned window through edit keys, voice starts, and a stray Esc', async () => {
    const { orchestrator, windows } = build('你好', () => Promise.resolve('ok'))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    orchestrator.onEditKey()
    expect(windows.hidden).toBe(0)
    orchestrator.onVoiceSessionStart()
    expect(windows.hidden).toBe(0)
    // An Esc pressed elsewhere is not aimed at the pinned window.
    orchestrator.onEsc(false)
    expect(windows.hidden).toBe(0)
    // An Esc with the cursor resting on a popup closes it.
    orchestrator.onEsc(true)
    expect(windows.hidden).toBe(1)
  })

  it('copies the captured text, and the toolbar close kills the gesture only', async () => {
    const { orchestrator, windows } = build('复制我', () => Promise.resolve('copy me'))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'copy-click' })
    expect(clipboard.written).toContain('复制我')
    // The close icon dismisses the toolbar and its pending capture; the
    // feature stays on.
    orchestrator.onSelectionUp(20, 20, 15, 15)
    await captureFlush()
    orchestrator.onAction({ type: 'toolbar-close' })
    expect(windows.hidden).toBe(1)
    expect(windows.toolbarHides).toBe(1)
    expect(orchestrator.gateState().enabled).toBe(true)
    // The pending capture is gone: regenerate no longer translates.
    orchestrator.onAction({ type: 'regenerate' })
    await captureFlush()
    expect(windows.commands.filter(c => c.type === 'done')).toHaveLength(0)
  })

  it('leaves a pinned result window alone when the toolbar closes', async () => {
    const { orchestrator, windows } = build('你好', () => Promise.resolve('ok'))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    // A new selection re-arms the toolbar while the pinned result stays.
    orchestrator.onSelectionUp(30, 30, 25, 25)
    await captureFlush()
    orchestrator.onAction({ type: 'toolbar-close' })
    expect(windows.hidden).toBe(0)
    expect(windows.toolbarHides).toBe(2)
  })

  it('keeps a settings-pinned direction, applies popup target changes for the reading only, and pins the window per display', async () => {
    const translate = vi.fn((t: string, f: string, to: string) => Promise.resolve(`${f}>${to}:${t}`))
    const { orchestrator, windows } = build('你好', translate)
    orchestrator.updateGate({ mode: 'pinned', pinnedFrom: 'zh', translationTo: 'en' })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    // The popup pin is display-local: it flips the glyph without touching settings.
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    expect(windows.commands.at(-1)).toMatchObject({ type: 'done', pinned: true })
    // A popup edit overrides the reading only; the durable pair stays 'en'.
    orchestrator.onAction({ type: 'target-change', to: 'ja' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('你好', 'zh', 'ja')
    orchestrator.onSelectionUp(30, 30, 25, 25)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('你好', 'zh', 'en')
    // Unpinning forgets a drag anchor and flips the glyph back.
    orchestrator.onAction({ type: 'pin-toggle', pinned: false })
    expect(windows.commands.at(-1)).toMatchObject({ pinned: false })
    expect(windows.anchorResets).toBe(1)
  })

  it('ignores the stored pinned pair while the mode is auto', async () => {
    const translate = vi.fn((t: string, f: string, to: string) => Promise.resolve(`${f}>${to}:${t}`))
    const { orchestrator } = build('你好', translate)
    orchestrator.updateGate({ mode: 'auto', pinnedFrom: 'zh', translationTo: 'ru' })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('你好', 'zh', 'en')
  })

  it('follows a system-language change on the next capture', async () => {
    let system: 'zh' | 'en' = 'zh'
    const translate = vi.fn((t: string, f: string, to: string) => Promise.resolve(`${f}>${to}:${t}`))
    const { orchestrator } = build('hello', translate, () => system)
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('hello', 'auto', 'zh')
    system = 'en'
    orchestrator.onSelectionUp(20, 20, 15, 15)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('hello', 'auto', 'en')
  })

  it('ignores selection events while signed out', async () => {
    const { orchestrator, windows } = build('x', () => Promise.resolve('y'))
    orchestrator.updateGate({ enabled: true, signedIn: false })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    expect(windows.shown).toEqual([])
  })

  it('respects a stored pinned direction from the gate', async () => {
    const { orchestrator, windows } = build('hello', (_t, f, to) => Promise.resolve(`${f}>${to}`))
    orchestrator.updateGate({ mode: 'pinned', pinnedFrom: 'en', translationTo: 'ru' })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    // A settings-pinned direction steers the pair without pinning the window.
    expect(windows.commands.at(-1)).toMatchObject({ from: 'en', to: 'ru', pinned: false })
  })
})
