import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { buildResultHtml, buildToolbarHtml, resultLabelsFor, toolbarLabelsFor } from '../src/text-selection/popup-html.ts'
import { MAX_TRANSLATE_TEXT_CHARS, TEXT_SELECTION_IPC, type TextSelectionResultCommand } from '../src/text-selection/text-selection-api.ts'

describe('buildToolbarHtml', () => {
  it('bakes the labels and dispatches the three actions', () => {
    const html = buildToolbarHtml(toolbarLabelsFor('zh-CN'))
    expect(html).toContain('翻译')
    expect(html).toContain('复制')
    expect(html).toContain('✕')
    expect(html).toContain("'translate-click'")
    expect(html).toContain("'copy-click'")
    expect(html).toContain("'toolbar-close'")
    expect(html).toContain('title="关闭"')
    expect(html).toContain(TEXT_SELECTION_IPC.toolbarSelection)
  })

  it('binds clicks to the displayed drag and drops a press spanning two selections', () => {
    let show!: (id: number) => void
    let relabel!: (value: { locale: string; labels: ReturnType<typeof toolbarLabelsFor> }) => void
    const actions: unknown[] = []
    const { window } = new JSDOM(buildToolbarHtml(toolbarLabelsFor('en-US')), {
      runScripts: 'dangerously',
      beforeParse(page) {
        Object.defineProperty(page, 'textSelection', {
          value: {
            onCommand: (channel: string, listener: (value: unknown) => void) => {
              if (channel === TEXT_SELECTION_IPC.locale) relabel = listener
              if (channel === TEXT_SELECTION_IPC.toolbarSelection) show = listener
            },
            sendAction: (action: unknown) => { actions.push(action) },
          },
        })
      },
    })
    const button = window.document.getElementById('translate')!
    const press = () => button.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    show(1)
    press()
    show(2)
    button.click()
    expect(actions).toEqual([])
    press()
    relabel({ locale: 'zh-CN', labels: toolbarLabelsFor('zh-CN') })
    expect(button.textContent).toBe('翻译')
    expect(window.document.getElementById('copy')!.textContent).toBe('复制')
    expect(window.document.getElementById('close')!.title).toBe('关闭')
    button.click()
    expect(actions).toEqual([{ type: 'translate-click', selectionId: 2 }])
    window.close()
  })

  it('escapes label text so markup cannot smuggle in', () => {
    const html = buildToolbarHtml({ translate: '<img>&', copy: '"', close: '\'' })
    expect(html).not.toContain('<img>')
    expect(html).toContain('&lt;img&gt;&amp;')
  })
})

describe('buildResultHtml', () => {
  it('switches labels in place while pending, pinned, copied or showing an error', async () => {
    const listeners = new Map<string, (payload: unknown) => void>()
    const actions: unknown[] = []
    const { window } = new JSDOM(buildResultHtml(resultLabelsFor('zh-CN')), {
      runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(page) {
        Object.defineProperty(page, 'textSelection', { value: {
          onCommand: (channel: string, listener: (payload: unknown) => void) => listeners.set(channel, listener),
          sendAction: async (action: unknown) => { actions.push(action); return true },
        } })
      },
    })
    try {
      const node = (selector: string) => window.document.querySelector<HTMLElement>(selector)!
      const render = listeners.get(TEXT_SELECTION_IPC.resultCommand)!
      const relabel = (locale: 'zh-CN' | 'en-US') => {
        listeners.get(TEXT_SELECTION_IPC.locale)!({ locale, labels: resultLabelsFor(locale) })
      }
      const pending: TextSelectionResultCommand = {
        type: 'show-result', revision: 1, original: 'hello', truncated: true, content: '', contentLanguage: null,
        from: 'auto', to: 'zh', pinned: true, detected: 'en',
      }
      render(pending)
      expect(node('#content').textContent).toBe('翻译中…')
      relabel('en-US')
      expect(node('#content').textContent).toBe('Translating…')
      expect(node('#errorText').textContent).toBe(resultLabelsFor('en-US').truncatedNote)
      expect(node('#pin').title).toBe('Unpin')
      expect(node('#close').title).toBe('Close')
      expect(node('#regen').title).toBe('Retranslate')
      expect(node('#from .label').textContent).toBe('Auto detect · English')
      expect(node('#to .label').textContent).toBe('Chinese')
      const done = { ...pending, type: 'done', revision: 2, content: '你好', contentLanguage: 'zh', truncated: false } as const
      render(done)
      const translation = node('#content').firstChild
      node('#to').click()
      relabel('zh-CN')
      expect(node('#to.open [data-code="ja"]').textContent).toBe('日语')
      expect(node('#from [data-code="auto"]').textContent).toBe('自动检测')
      expect(node('#origLang').textContent).toBe('原文 · 英语')
      expect(node('#resultLang').textContent).toBe('译文 · 中文')
      expect(node('#content').firstChild).toBe(translation)
      expect(actions).toEqual([])
      node('#copy').click()
      await new Promise(resolve => setImmediate(resolve))
      expect(node('#copy').textContent).toBe('✓ 已复制')
      relabel('en-US')
      expect(node('#copy').textContent).toBe('✓ Copied')
      expect(actions).toEqual([{ type: 'copy-content', revision: 2 }])
      render({ ...done, errorNote: '' })
      expect(node('#errorText').textContent).toBe('Translation failed')
      relabel('zh-CN')
      expect(node('#errorText').textContent).toBe('翻译失败')
      render({ ...done, errorNote: 'provider message' })
      relabel('en-US')
      expect(node('#errorText').textContent).toBe('provider message')
      expect(node('#content').textContent).toBe('你好')
      expect(node('#original').textContent).toBe('hello')
    } finally {
      window.close()
    }
  })

  it.each(['zh-CN', 'en-US'] as const)('shares the caption alert between truncation and translation errors (%s)', (locale) => {
    const labels = resultLabelsFor(locale)
    let render!: (command: TextSelectionResultCommand) => void
    const { window } = new JSDOM(buildResultHtml(labels), {
      runScripts: 'dangerously',
      beforeParse(page) {
        Object.defineProperty(page, 'textSelection', {
          value: { onCommand: (_channel: string, listener: typeof render) => { render = listener } },
        })
      },
    })
    try {
      const done: TextSelectionResultCommand = {
        type: 'done', revision: 1, original: 'a'.repeat(MAX_TRANSLATE_TEXT_CHARS), truncated: true,
        content: 'answer', contentLanguage: 'zh', from: 'en', to: 'zh', pinned: false, detected: 'en',
      }
      const alert = window.document.querySelector<HTMLElement>('.result-cap [role="alert"]')!
      const message = alert.querySelector('#errorText')!
      render({ ...done, type: 'show-result', contentLanguage: null })
      expect(alert.hidden).toBe(false)
      expect(message.textContent).toBe(labels.truncatedNote)
      expect(message.textContent).toContain(String(MAX_TRANSLATE_TEXT_CHARS))
      render({ ...done, errorNote: 'offline' })
      expect(message.textContent).toBe(labels.truncatedNote + ' · offline')
      expect(alert.title).toBe(message.textContent)
      render(done)
      expect(message.textContent).toBe(labels.truncatedNote)
      expect(window.document.getElementById('content')?.textContent).toBe('answer')
      render({ ...done, truncated: false })
      expect(alert.hidden).toBe(true)
      expect(alert.title).toBe('')
    } finally {
      window.close()
    }
  })

  it.each(['zh-CN', 'en-US'] as const)('retains only the same original’s translation during refresh (%s)', (locale) => {
    let render!: (command: TextSelectionResultCommand) => void
    const { window } = new JSDOM(buildResultHtml(resultLabelsFor(locale)), {
      runScripts: 'dangerously',
      beforeParse(page) {
        Object.defineProperty(page, 'textSelection', {
          value: { onCommand: (_channel: string, listener: typeof render) => { render = listener } },
        })
      },
    })
    try {
      const done: TextSelectionResultCommand = {
        type: 'done', revision: 1, original: 'first', truncated: false, content: 'previous answer', contentLanguage: 'zh',
        from: 'en', to: 'zh', pinned: false, detected: 'en',
      }
      const content = window.document.getElementById('content')
      render(done)
      const copy = window.document.querySelector<HTMLButtonElement>('#copy')
      render({ ...done, type: 'show-result', to: 'ja' })
      expect(content?.textContent).toBe('previous answer')
      expect(content?.classList.contains('stale')).toBe(true)
      expect(copy?.disabled).toBe(false)
      expect(window.document.getElementById('resultLang')?.textContent).toContain(resultLabelsFor(locale).languages.zh)
      const caption = window.document.getElementById('resultLang')!.parentElement!
      const notice = window.document.getElementById('errorNote')!
      const message = 'Unable to translate <text> '.repeat(8)
      render({ ...done, to: 'en', errorNote: message })
      expect(notice.parentElement).toBe(caption)
      expect(copy?.parentElement).toBe(caption)
      expect(caption.closest('.result')).toBeNull()
      expect(notice.hidden).toBe(false)
      expect(notice.title).toBe(message)
      expect(notice.querySelector('#errorText')?.textContent).toBe(message)
      expect(content?.textContent).toBe('previous answer')
      expect(copy?.disabled).toBe(false)
      render({ ...done, original: 'second', type: 'show-result', content: '', contentLanguage: null })
      expect(notice.hidden).toBe(true)
      expect(notice.title).toBe('')
      expect(content?.textContent).toBe(resultLabelsFor(locale).translating)
      expect(copy?.disabled).toBe(true)
      render({ ...done, content: 'first', errorNote: 'offline', contentLanguage: null })
      expect(copy?.disabled).toBe(true)
      expect(content?.classList.contains('stale')).toBe(false)
    } finally {
      window.close()
    }
  })

  it('confirms only successful copies of the visible revision', async () => {
    let render!: (command: TextSelectionResultCommand) => void
    let write = Promise.withResolvers<boolean>()
    const actions: unknown[] = []
    const labels = resultLabelsFor('zh-CN')
    const { window } = new JSDOM(buildResultHtml(labels), {
      runScripts: 'dangerously', pretendToBeVisual: true,
      beforeParse(page) {
        Object.defineProperty(page, 'textSelection', { value: {
          onCommand: (_channel: string, listener: typeof render) => { render = listener },
          sendAction: (action: unknown) => { actions.push(action); return write.promise },
        } })
      },
    })
    try {
      const done: TextSelectionResultCommand = {
        type: 'done', revision: 7, original: 'first', truncated: false, content: 'answer', contentLanguage: 'zh',
        from: 'en', to: 'zh', pinned: false, detected: 'en',
      }
      const button = window.document.querySelector<HTMLButtonElement>('#copy')!
      const original = window.document.getElementById('original')!
      const label = window.document.getElementById('origLang')!
      render(done)
      button.click()
      expect(actions[0]).toEqual({ type: 'copy-content', revision: 7 })
      expect(button.textContent).toBe(labels.copyButton)
      write.resolve(false)
      await new Promise(resolve => setImmediate(resolve))
      expect(button.textContent).toBe(labels.copyButton)
      write = Promise.withResolvers<boolean>()
      button.click()
      original.dispatchEvent(new window.MouseEvent('dblclick'))
      expect(actions.at(-1)).toEqual({ type: 'copy-original', revision: 7 })
      write.resolve(true)
      await new Promise(resolve => setImmediate(resolve))
      expect(button.textContent).toContain(labels.copiedLabel)
      expect(label.textContent).toContain(labels.copiedLabel)
      button.click()
      render({ ...done, revision: 8, original: 'second' })
      await new Promise(resolve => setImmediate(resolve))
      expect(button.textContent).toBe(labels.copyButton)
      expect(label.textContent).not.toContain(labels.copiedLabel)
    } finally {
      window.close()
    }
  })

  it('bakes the copy, the language table, and the wire channel from the shared constant', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    expect(html).toContain('原文')
    expect(html).toContain('译文')
    expect(html).toContain('中文')
    expect(html).toContain(JSON.stringify(TEXT_SELECTION_IPC.resultCommand))
    expect(html).toContain(JSON.stringify(resultLabelsFor('zh-CN').languages))
  })

  it('bakes the English copy for the en-US locale', () => {
    const html = buildResultHtml(resultLabelsFor('en-US'))
    expect(html).toContain('Original')
    expect(html).toContain('Translation')
    expect(html).not.toContain('原文')
  })

  it('closes the pill menu in-page, never the popup window itself', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    expect(html).toContain('closeMenu()')
    // A bare close() call resolves to window.close() and destroys the window.
    expect(html).not.toMatch(/(?<![.\w])close\(\)/u)
  })

  it('resets the open pill menu and copied feedback when the page hides', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    // An outside press hides the window through the host hook; that click
    // never reaches the renderer, so the hide transition itself must close
    // an open menu and restore the copy button.
    expect(html).toContain("document.visibilityState !== 'hidden'")
    expect(html).toContain("querySelectorAll('.pill.open')")
    expect(html).toContain('clearTimeout(copyTimer)')
  })

  it('keeps the error bar hidden on success — the flex rule must not defeat [hidden]', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    // An author display declaration overrides the UA [hidden] rule; this
    // author rule restores the hide for every non-error command.
    expect(html).toContain('.error[hidden]{display:none;}')
  })

  it('caps the original block and scrolls both panes with slim scrollbars', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    // A long original must not push the translation out of the window. The cap
    // is a percentage of the panel height, which only resolves when the
    // body-to-viewport height chain is definite.
    expect(html).toMatch(/html,body\{[^}]*height:100%[^}]*\}/u)
    expect(html).toContain('max-height:38%')
    expect(html).toContain('.orig::-webkit-scrollbar,.result::-webkit-scrollbar{width:6px;}')
    expect(html).toContain('position:sticky')
  })

  it('states the auto detection on the source pill, not a detached foot line', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    expect(html).toContain('fromPill.display(labels.autoDetect')
    expect(html).not.toContain('detectedPrefix')
    expect(html).not.toContain('id="detected"')
  })

  it('renders the direction pin with an immediate tooltip', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    expect(html).toContain("command.pinned ? '📌' : '📍'")
    expect(html).toContain('labels.pinOn')
    expect(html).toContain('labels.pinOff')
  })
})

describe('buildResultHtml tier-one polish', () => {
  it('bakes the copy confirmation and the entry-animation replay', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    expect(html).toContain('已复制')
    expect(html).toContain('visibilitychange')
    expect(html).toContain('data-entry')
    expect(html).toContain('animation:entry')
    expect(html).toContain("classList.toggle('pending'")
    const en = buildResultHtml(resultLabelsFor('en-US'))
    expect(en).toContain('Copied')
  })

  it.each(['zh-CN', 'en-US'] as const)('shows the toolbar at full opacity without an entrance animation (%s)', (locale) => {
    const html = buildToolbarHtml(toolbarLabelsFor(locale))
    expect(html).toContain('#translate{background:#4d6bfe')
    expect(html).not.toContain('@keyframes')
    expect(html).not.toContain('animation:')
    expect(html).not.toContain('visibilitychange')
    expect(html).not.toContain('data-entry')
  })
})
