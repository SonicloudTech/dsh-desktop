import { describe, expect, it, vi } from 'vitest'

const clipboardState = vi.hoisted(() => ({ text: '', reads: 0 }))
vi.mock('electron', () => ({
  clipboard: {
    readText: () => { clipboardState.reads += 1; return Promise.resolve(clipboardState.text) },
    writeText: (text: string) => { clipboardState.text = text; return Promise.resolve() },
  },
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

  it('ignores selections outside text context', () => {
    const detector = createSelectionDetector()
    detector.onMouseDown(10, 10, false)
    expect(detector.onMouseUp(200, 40, false, Date.now() + 500).action).toBe('none')
  })

  it('drops an unpaired release and honors the double-click cooldown', () => {
    const detector = createSelectionDetector()
    expect(detector.onMouseUp(200, 40, true, Date.now()).action).toBe('none')
    const now = Date.now()
    detector.onMouseDown(10, 10, true)
    expect(detector.onMouseUp(12, 11, true, now).action).toBe('none')
    detector.onMouseDown(11, 10, true)
    expect(detector.onMouseUp(13, 11, true, now + 30).action).toBe('select')
    detector.reset()
    detector.onMouseDown(10, 10, true)
    expect(detector.onMouseUp(12, 11, true, now + 60).action).toBe('none')
    detector.onMouseDown(11, 10, true)
    expect(detector.onMouseUp(13, 11, true, now + 90).action).toBe('none')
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
  function apiFixture(sequencePath: number[], copyOk = true) {
    let reads = 0
    return {
      clipboardSequence: () => sequencePath[Math.min(reads++, sequencePath.length - 1)] ?? 0,
      sendCopyShortcut: () => copyOk,
    }
  }

  it('returns the clipboard text after the sequence moves', async () => {
    clipboardState.text = '  你好划词  '
    const api = apiFixture([5, 5, 9])
    const text = await captureSelectedText({ api, wait: () => Promise.resolve() })
    expect(text).toBe('你好划词')
  })

  it('returns null when the copy injection fails', async () => {
    const api = apiFixture([5, 9], false)
    await expect(captureSelectedText({ api, wait: () => Promise.resolve() })).resolves.toBeNull()
  })

  it('returns null when the clipboard never changes', async () => {
    clipboardState.text = 'stale'
    const api = apiFixture([5, 5, 5, 5])
    const waits: number[] = []
    await expect(captureSelectedText({ api, wait: (ms) => { waits.push(ms); return Promise.resolve() } })).resolves.toBeNull()
    expect(waits.length).toBeGreaterThan(0)
  })

  it('caps the captured length and trims blank-looking text to null', async () => {
    clipboardState.text = 'x'.repeat(MAX_TRANSLATE_TEXT_CHARS + 100)
    const api = apiFixture([5, 9])
    expect((await captureSelectedText({ api, wait: () => Promise.resolve() }))?.length).toBe(MAX_TRANSLATE_TEXT_CHARS)
    clipboardState.text = '\u3000\u200b\n'
    const api2 = apiFixture([5, 9])
    await expect(captureSelectedText({ api: api2, wait: () => Promise.resolve() })).resolves.toBeNull()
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
