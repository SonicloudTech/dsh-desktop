import { describe, expect, it, vi } from 'vitest'

const clipboard = vi.hoisted(() => ({ written: [] as string[], text: '' }))
vi.mock('electron', () => ({
  clipboard: {
    readText: () => Promise.resolve(clipboard.text),
    writeText: (text: string) => { clipboard.written.push(text); return Promise.resolve() },
  },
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

function build(text: string, translate: (t: string, f: string, to: string) => Promise<string>) {
  clipboard.text = text
  const windows = windowsSpy()
  const saved: Record<string, unknown>[] = []
  const orchestrator = createTextSelectionOrchestrator({
    windows,
    detector: createSelectionDetector(),
    api: apiFixture(),
    translate,
    savePrefs: (patch) => { saved.push(patch); return Promise.resolve() },
    systemLanguage: 'zh',
    locale: 'zh-CN',
    writeText: (t) => { clipboard.written.push(t) },
    captureDelayMs: 0,
    captureWait: () => Promise.resolve(),
  })
  orchestrator.updateGate({ enabled: true, signedIn: true })
  return { orchestrator, windows, saved }
}

async function captureFlush(): Promise<void> { await new Promise(resolve => setTimeout(resolve, 20)) }

describe('createTextSelectionOrchestrator', () => {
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
    const { orchestrator, windows, saved } = build('复制我', () => Promise.resolve('copy me'))
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'copy-click' })
    expect(clipboard.written).toContain('复制我')
    // The close icon dismisses the toolbar and its pending capture; the
    // feature stays on and nothing is persisted.
    orchestrator.onSelectionUp(20, 20, 15, 15)
    await captureFlush()
    orchestrator.onAction({ type: 'toolbar-close' })
    expect(windows.hidden).toBe(1)
    expect(windows.toolbarHides).toBe(1)
    expect(saved).toHaveLength(0)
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

  it('keeps a settings-pinned direction, persists target changes, and pins the window per display', async () => {
    const translate = vi.fn((t: string, f: string, to: string) => Promise.resolve(`${f}>${to}:${t}`))
    const { orchestrator, windows, saved } = build('你好', translate)
    orchestrator.updateGate({ mode: 'pinned', pinnedFrom: 'zh', translationTo: 'en' })
    orchestrator.onSelectionUp(10, 10, 5, 5)
    await captureFlush()
    orchestrator.onAction({ type: 'translate-click' })
    await captureFlush()
    // The popup pin is display-local: it flips the glyph without touching settings.
    orchestrator.onAction({ type: 'pin-toggle', pinned: true })
    expect(saved).toHaveLength(0)
    expect(windows.commands.at(-1)).toMatchObject({ type: 'done', pinned: true })
    orchestrator.onAction({ type: 'target-change', to: 'ja' })
    await captureFlush()
    expect(translate).toHaveBeenLastCalledWith('你好', 'zh', 'ja')
    expect(saved.at(-1)).toMatchObject({ textSelectionTranslationTo: 'ja' })
    // Unpinning forgets a drag anchor and flips the glyph back.
    orchestrator.onAction({ type: 'pin-toggle', pinned: false })
    expect(windows.commands.at(-1)).toMatchObject({ pinned: false })
    expect(windows.anchorResets).toBe(1)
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
