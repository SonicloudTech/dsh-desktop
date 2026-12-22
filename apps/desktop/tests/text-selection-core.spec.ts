import { describe, expect, it, vi } from 'vitest'

const clipboardState = vi.hoisted(() => ({
  text: '',
  reads: 0,
  write: vi.fn(async () => {}),
  writeText: vi.fn(async (text: string) => { clipboardState.text = text }),
}))
vi.mock('electron', () => ({
  clipboard: {
    readText: () => { clipboardState.reads += 1; return Promise.resolve(clipboardState.text) },
    writeText: clipboardState.writeText,
    read: () => Promise.resolve([]),
    write: clipboardState.write,
    has: () => Promise.resolve(false),
  },
  ClipboardItem: function ClipboardItem(_entries: unknown) {},
  screen: { getCursorScreenPoint: () => ({ x: 100, y: 200 }) },
}))

import { DETECTOR_CONSTANTS, createSelectionDetector } from '../src/text-selection/detector.ts'
import { mapSystemLocale, resolveTextSelectionDirection } from '../src/text-selection/direction.ts'
import { isTextSelectionLanguage, MAX_TRANSLATE_TEXT_CHARS, TEXT_SELECTION_LANGUAGES } from '../src/text-selection/text-selection-api.ts'
import { captureSelectedText } from '../src/text-selection/capture.ts'
import { TEXT_CONTEXT_BLOCKED_CLASSES } from '../src/text-selection/win-input-api.ts'

describe('resolveTextSelectionDirection', () => {
  it('translates Chinese text into the system language', () => {
    expect(resolveTextSelectionDirection({ text: '今天天气很好', systemLanguage: 'en' })).toEqual({ from: 'zh', to: 'en', detected: 'zh' })
  })

  it('flips Chinese into English on a Chinese system', () => {
    expect(resolveTextSelectionDirection({ text: '今天天气很好', systemLanguage: 'zh' })).toEqual({ from: 'zh', to: 'en', detected: 'zh' })
  })

  it('translates non-Chinese text into the system language with auto source', () => {
    expect(resolveTextSelectionDirection({ text: 'hello world', systemLanguage: 'zh' })).toEqual({ from: 'auto', to: 'zh', detected: null })
    expect(resolveTextSelectionDirection({ text: '今日はいい天気', systemLanguage: 'zh' })).toEqual({ from: 'auto', to: 'zh', detected: null })
  })

  it('falls to Chinese when the system language is unknown', () => {
    expect(resolveTextSelectionDirection({ text: 'hello', systemLanguage: null })).toEqual({ from: 'auto', to: 'zh', detected: null })
    expect(resolveTextSelectionDirection({ text: '你好', systemLanguage: null })).toEqual({ from: 'zh', to: 'en', detected: 'zh' })
  })

  it('lets a pinned pair win, including the same-language pair', () => {
    expect(resolveTextSelectionDirection({ text: '你好', systemLanguage: 'zh', pinnedFrom: 'zh', pinnedTo: 'zh' }))
      .toEqual({ from: 'zh', to: 'zh', detected: 'zh' })
    expect(resolveTextSelectionDirection({ text: 'hello', systemLanguage: 'zh', pinnedFrom: 'auto', pinnedTo: 'ja' }))
      .toEqual({ from: 'auto', to: 'ja', detected: null })
  })
})

describe('mapSystemLocale', () => {
  it('maps BCP-47 tags and rejects unmappable ones', () => {
    expect(mapSystemLocale('zh-CN')).toBe('zh')
    expect(mapSystemLocale('en_US')).toBe('en')
    expect(mapSystemLocale('pt-BR')).toBe('pt')
    expect(mapSystemLocale('fr')).toBe('fr')
    expect(mapSystemLocale('tr-TR')).toBeNull()
  })
})

describe('createSelectionDetector', () => {
  it('resolves a held drag as a selection', () => {
    const detector = createSelectionDetector()
    detector.onMouseDown(10, 10, true)
    const decision = detector.onMouseUp(200, 40, true, Date.now() + 500)
    expect(decision).toEqual({ action: 'select', downX: 10, downY: 10 })
  })

  it('reads a short far jump as a drag regardless of duration', () => {
    const detector = createSelectionDetector()
    detector.onMouseDown(10, 10, true)
    const decision = detector.onMouseUp(60, 10, true, Date.now() + 10)
    expect(decision.action).toBe('select')
  })

  it('treats a brief small move as a click, and the pair as a double-click selection', () => {
    const detector = createSelectionDetector()
    const now = Date.now()
    detector.onMouseDown(10, 10, true)
    expect(detector.onMouseUp(12, 11, true, now + 20).action).toBe('none')
    detector.onMouseDown(11, 10, true)
    expect(detector.onMouseUp(13, 11, true, now + 60).action).toBe('select')
  })

  it.each([[false, true], [true, false], [false, false]])('drops a drag and breaks the click chain for %s → %s', (press, release) => {
    const detector = createSelectionDetector()
    const click = (): string => {
      detector.onMouseDown(10, 10, true)
      return detector.onMouseUp(10, 10, true, Date.now()).action
    }
    expect(click()).toBe('none')
    detector.onMouseDown(100, 10, press)
    expect(detector.onMouseUp(10, 10, release, Date.now()).action).toBe('none')
    expect(click()).toBe('none')
    detector.onMouseDown(10, 10, press)
    expect(detector.onMouseUp(10, 10, release, Date.now()).action).toBe('none')
    expect(click()).toBe('none')
  })

  it('drops an unpaired release and honors the double-click cooldown', () => {
    const detector = createSelectionDetector()
    expect(detector.onMouseUp(200, 40, true, Date.now()).action).toBe('none')
    const now = Date.now()
    detector.onMouseDown(10, 10, true)
    expect(detector.onMouseUp(12, 11, true, now).action).toBe('none')
    detector.onMouseDown(11, 10, true)
    expect(detector.onMouseUp(13, 11, true, now + 30).action).toBe('select')
    detector.onMouseDown(10, 10, true)
    expect(detector.onMouseUp(12, 11, true, now + 60).action).toBe('none')
    detector.onMouseDown(11, 10, true)
    expect(detector.onMouseUp(13, 11, true, now + 90).action).toBe('none')
  })

  it('clears presses, prior clicks and cooldown across a reset', () => {
    const detector = createSelectionDetector()
    const click = (): string => {
      detector.onMouseDown(10, 10, true)
      return detector.onMouseUp(10, 10, true, Date.now()).action
    }
    expect(click()).toBe('none')
    detector.onMouseDown(10, 10, true)
    detector.reset()
    expect(detector.onMouseUp(90, 90, true, Date.now()).action).toBe('none')
    expect(click()).toBe('none')
    expect(click()).toBe('select')
    detector.reset()
    expect(click()).toBe('none')
    expect(click()).toBe('select')
  })

  it('keeps thresholds self-consistent with the documented constants', () => {
    expect(DETECTOR_CONSTANTS.dragMinDistancePx).toBe(4)
    expect(DETECTOR_CONSTANTS.dragMinDurationMs).toBe(80)
    expect(DETECTOR_CONSTANTS.dragClearDistancePx).toBe(24)
    expect(DETECTOR_CONSTANTS.doubleClickMaxMs).toBe(500)
    expect(DETECTOR_CONSTANTS.doubleClickCooldownMs).toBe(800)
  })
})

describe('captureSelectedText', () => {
  function apiFixture(sequencePath: number[], copyOk = true, foreground: string | null = null) {
    let reads = 0
    return {
      clipboardSequence: () => sequencePath[Math.min(reads++, sequencePath.length - 1)] ?? 0,
      sendCopyShortcut: () => copyOk,
      foregroundClassName: () => foreground,
    }
  }

  it('returns the clipboard text after the sequence moves', async () => {
    clipboardState.text = '  你好划词  '
    const api = apiFixture([5, 5, 5, 9])
    const text = await captureSelectedText({ api, wait: () => Promise.resolve() })
    expect(text).toBe('你好划词')
  })

  it('returns null when the copy injection fails', async () => {
    const api = apiFixture([5, 5, 9], false)
    await expect(captureSelectedText({ api, wait: () => Promise.resolve() })).resolves.toBeNull()
  })

  it('returns null when the clipboard never changes', async () => {
    clipboardState.text = 'stale'
    const api = apiFixture([5, 5, 5, 5, 5])
    const waits: number[] = []
    await expect(captureSelectedText({ api, wait: (ms) => { waits.push(ms); return Promise.resolve() } })).resolves.toBeNull()
    expect(waits.length).toBeGreaterThan(0)
  })

  it('caps the captured length and trims blank-looking text to null', async () => {
    clipboardState.text = 'x'.repeat(MAX_TRANSLATE_TEXT_CHARS + 100)
    const api = apiFixture([5, 5, 9])
    expect((await captureSelectedText({ api, wait: () => Promise.resolve() }))?.length).toBe(MAX_TRANSLATE_TEXT_CHARS)
    clipboardState.text = '\u3000\u200b\n'
    const api2 = apiFixture([5, 5, 9])
    await expect(captureSelectedText({ api: api2, wait: () => Promise.resolve() })).resolves.toBeNull()
  })

  it('restores the pre-copy text backup after reading the selection', async () => {
    const reads = ['用户原有的文本', '划选的文本']
    const wrote: string[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve(reads.shift() ?? ''),
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBe('划选的文本')
    expect(wrote).toEqual(['用户原有的文本'])
  })

  it('restores the generic clipboard entries backup as-is', async () => {
    const entries = [{ 'image/png': 'png-bytes' }, { 'text/html': '<b>html</b>' }]
    const written: unknown[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('划选的文本'),
      readClipboard: () => Promise.resolve(entries),
      writeClipboard: (items) => { written.push(items) },
    })).resolves.toBe('划选的文本')
    expect(written).toEqual([entries])
  })

  it('does not restore when the copy injection fails or the write never arrives', async () => {
    const wrote: string[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9], false),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('用户原有的文本'),
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBeNull()
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 5, 5, 5]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('用户原有的文本'),
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBeNull()
    expect(wrote).toEqual([])
  })

  it('backs up the new revision when the clipboard changes during the first backup', async () => {
    const writeClipboard = vi.fn()
    const readClipboard = vi.fn()
      .mockResolvedValueOnce([{ 'text/plain': 'old' }])
      .mockResolvedValueOnce([{ 'text/plain': 'new' }])
    await expect(captureSelectedText({
      api: apiFixture([5, 6, 6, 6, 9]), wait: async () => {},
      readClipboard, writeClipboard, readText: async () => 'selection',
    })).resolves.toBe('selection')
    expect(writeClipboard).toHaveBeenCalledWith([{ 'text/plain': 'new' }])
  })

  it('gives up before sending copy if both backup attempts are unstable', async () => {
    const sendCopyShortcut = vi.fn(() => true)
    const readClipboard = vi.fn(async () => [])
    await expect(captureSelectedText({
      api: { ...apiFixture([5, 6, 6, 7, 8]), sendCopyShortcut }, readClipboard,
    })).resolves.toBeNull()
    expect(readClipboard).toHaveBeenCalledTimes(2)
    expect(sendCopyShortcut).not.toHaveBeenCalled()
  })

  it.each([
    { step: 'text read', revisions: [5, 5, 9, 11] },
    { step: 'image check', revisions: [5, 5, 9, 9, 11] },
  ])('discards the text and leaves a competing copy alone during the $step', async ({ revisions }) => {
    const writeClipboard = vi.fn()
    await expect(captureSelectedText({
      api: apiFixture(revisions), wait: async () => {},
      readClipboard: async () => [{ 'text/plain': 'original' }],
      readText: async () => 'manual copy', writeClipboard,
    })).resolves.toBeNull()
    expect(writeClipboard).not.toHaveBeenCalled()
  })

  it.each(['write', 'writeText'] as const)('waits for the Electron %s promise before starting a queued capture', async (method) => {
    const restoring = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    clipboardState[method].mockImplementationOnce(() => {
      restoring.resolve(undefined)
      return release.promise
    })
    const reads = ['backup', 'selection']
    const first = captureSelectedText({
      api: apiFixture([5, 5, 9]), wait: async () => {},
      readText: async () => reads.shift() ?? '',
      readClipboard: async () => method === 'write' ? [{ 'text/plain': 'backup' }] : [],
    })
    const readClipboard = vi.fn(async () => [])
    const second = captureSelectedText({ api: apiFixture([9, 9, 11]), readClipboard, wait: async () => {} })
    await restoring.promise
    try {
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(readClipboard).not.toHaveBeenCalled()
    } finally {
      release.resolve(undefined)
    }
    await expect(first).resolves.toBe('selection')
    await second
    expect(readClipboard).toHaveBeenCalledOnce()
  })

  it.each(['write', 'writeText'] as const)('contains a rejected Electron %s and releases the queue', async (method) => {
    clipboardState[method].mockRejectedValueOnce(new Error('busy'))
    const reads = ['backup', 'selection']
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9]), wait: async () => {},
      readText: async () => reads.shift() ?? '',
      readClipboard: async () => method === 'write' ? [{ 'text/plain': 'backup' }] : [],
    })).resolves.toBe('selection')
    await expect(captureSelectedText({
      api: apiFixture([9, 9, 11]), wait: async () => {}, readText: async () => 'second',
    })).resolves.toBe('second')
  })

  it('skips a stale queued gesture before any clipboard reads', async () => {
    const readClipboard = vi.fn(async () => [])
    let current = true
    const capture = captureSelectedText({ api: apiFixture([5, 5, 9]), readClipboard, isCurrent: () => current })
    current = false
    await expect(capture).resolves.toBeNull()
    expect(readClipboard).not.toHaveBeenCalled()
  })

  it('cancels before injection if the gesture expires during backup', async () => {
    let current = true
    const sendCopyShortcut = vi.fn(() => true)
    await expect(captureSelectedText({
      api: { ...apiFixture([5, 5, 9]), sendCopyShortcut },
      isCurrent: () => current,
      readText: async () => { current = false; return 'backup' },
    })).resolves.toBeNull()
    expect(sendCopyShortcut).not.toHaveBeenCalled()
  })

  it('still restores after a gesture expires with copy in flight', async () => {
    let current = true
    const writeText = vi.fn()
    const reads = ['backup', 'selection']
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9]), isCurrent: () => current,
      wait: async () => { current = false },
      readText: async () => reads.shift() ?? '', writeText,
    })).resolves.toBeNull()
    expect(writeText).toHaveBeenCalledWith('backup')
  })

  it('keeps a newly written image (a fresh screenshot) instead of restoring over it', async () => {
    const wrote: string[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('划选的文本'),
      clipboardHasImage: () => true,
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBe('划选的文本')
    expect(wrote).toEqual([])
  })

  it('restores even when the captured selection reads as blank', async () => {
    const reads = ['用户原有的文本', '\u3000\n']
    const wrote: string[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve(reads.shift() ?? ''),
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBeNull()
    expect(wrote).toEqual(['用户原有的文本'])
  })

  it('skips the write-back when the selection equals the backup', async () => {
    const wrote: string[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('同一句文本'),
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBe('同一句文本')
    expect(wrote).toEqual([])
  })

  it('leaves an empty clipboard un-restored and still ends the capture', async () => {
    const wrote: string[] = []
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9]),
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve(''),
      writeText: (text) => { wrote.push(text) },
    })).resolves.toBeNull()
    expect(wrote).toEqual([])
  })

  it('serializes overlapping captures: the second backs up only after the first restored', async () => {
    const events: string[] = []
    let release: (() => void) | undefined
    const parked = new Promise<void>((resolve) => { release = resolve })
    const seq = (path: number[]): { clipboardSequence(): number } => {
      let reads = 0
      return { clipboardSequence: () => path[Math.min(reads++, path.length - 1)] ?? 0 }
    }
    const reads1 = ['第一次的用户内容', '第一次选区']
    const first = captureSelectedText({
      api: { ...seq([5, 5, 9, 9]), sendCopyShortcut: () => true, foregroundClassName: () => null },
      wait: () => parked,
      readText: () => { events.push('read1'); return Promise.resolve(reads1.shift() ?? '') },
      writeText: () => { events.push('restore1') },
    })
    const reads2 = ['第二次的用户内容', '第二次选区']
    const second = captureSelectedText({
      api: { ...seq([9, 9, 12, 12]), sendCopyShortcut: () => true, foregroundClassName: () => null },
      wait: () => Promise.resolve(),
      readText: () => { events.push('read2'); return Promise.resolve(reads2.shift() ?? '') },
      writeText: () => { events.push('restore2') },
    })
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(events).toEqual(['read1'])
    release?.()
    await expect(first).resolves.toBe('第一次选区')
    await expect(second).resolves.toBe('第二次选区')
    expect(events).toEqual(['read1', 'read1', 'restore1', 'read2', 'read2', 'restore2'])
  })

  it('skips excluded windows even when the other foreground reading is missing or identical', async () => {
    const blocked = process.platform === 'darwin' ? 'Finder' : 'ConsoleWindowClass'
    for (const [gestureForeground, current] of [[blocked, null], [null, blocked], [blocked, blocked]] as const) {
      const api = apiFixture([5, 5, 9], true, current)
      const send = vi.spyOn(api, 'sendCopyShortcut')
      await expect(captureSelectedText({ api, gestureForeground })).resolves.toBeNull()
      expect(send).not.toHaveBeenCalled()
    }
  })

  it('aborts when the foreground changed between the gesture and the injection', async () => {
    let injected = false
    const api = {
      ...apiFixture([5, 5, 9, 9]),
      sendCopyShortcut: (): boolean => { injected = true; return true },
      foregroundClassName: () => '#32770',
    }
    await expect(captureSelectedText({
      api,
      gestureForeground: 'Chrome_WidgetWin_1',
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('宿主应用的旧选区'),
    })).resolves.toBeNull()
    expect(injected).toBe(false)
  })

  it('captures when the foreground still matches or the gesture reading was unavailable', async () => {
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9], true, 'Chrome_WidgetWin_1'),
      gestureForeground: 'Chrome_WidgetWin_1',
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('划选的文本'),
    })).resolves.toBe('划选的文本')
    await expect(captureSelectedText({
      api: apiFixture([5, 5, 9, 9], true, 'Chrome_WidgetWin_1'),
      gestureForeground: null,
      wait: () => Promise.resolve(),
      readText: () => Promise.resolve('划选的文本'),
    })).resolves.toBe('划选的文本')
  })
})

describe('language table', () => {
  it('validates language codes and blocks the destructive foreground classes', () => {
    for (const code of TEXT_SELECTION_LANGUAGES) expect(isTextSelectionLanguage(code)).toBe(true)
    expect(isTextSelectionLanguage('auto')).toBe(false)
    expect(isTextSelectionLanguage('xx')).toBe(false)
    expect(TEXT_CONTEXT_BLOCKED_CLASSES).toContain('CabinetWClass')
    expect(TEXT_CONTEXT_BLOCKED_CLASSES).toContain('mintty')
  })
})
