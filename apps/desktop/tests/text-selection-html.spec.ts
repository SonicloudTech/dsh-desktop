import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { buildResultHtml, buildToolbarHtml, resultLabelsFor, toolbarLabelsFor } from '../src/text-selection/popup-html.ts'
import { TEXT_SELECTION_IPC, type TextSelectionResultCommand } from '../src/text-selection/text-selection-api.ts'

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
    // The page never subscribes to a command channel — the label channel is gone.
    expect(html.includes('onCommand')).toBe(false)
  })

  it('escapes label text so markup cannot smuggle in', () => {
    const html = buildToolbarHtml({ translate: '<img>&', copy: '"', close: '\'' })
    expect(html).not.toContain('<img>')
    expect(html).toContain('&lt;img&gt;&amp;')
  })
})

describe('buildResultHtml', () => {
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
        type: 'done', revision: 1, original: 'first', content: 'previous answer', contentLanguage: 'zh',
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
      render({ ...done, original: 'second', type: 'show-result', content: 'loading', contentLanguage: null })
      expect(content?.textContent).toBe('loading')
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
        type: 'done', revision: 7, original: 'first', content: 'answer', contentLanguage: 'zh',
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
    expect(html).toContain('fromPill.display(autoLabel')
    expect(html).not.toContain('detectedPrefix')
    expect(html).not.toContain('id="detected"')
  })

  it('renders the direction pin with an immediate tooltip', () => {
    const html = buildResultHtml(resultLabelsFor('zh-CN'))
    expect(html).toContain("command.pinned ? '📌' : '📍'")
    expect(html).toContain('pinOnLabel')
    expect(html).toContain('pinOffLabel')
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
