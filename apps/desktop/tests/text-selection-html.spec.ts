import { describe, expect, it } from 'vitest'
import { buildResultHtml, buildToolbarHtml, resultLabelsFor, toolbarLabelsFor } from '../src/text-selection/popup-html.ts'
import { TEXT_SELECTION_IPC } from '../src/text-selection/text-selection-api.ts'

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
    expect(html).toContain("classList.toggle('pending'")
    const en = buildResultHtml(resultLabelsFor('en-US'))
    expect(en).toContain('Copied')
  })

  it('styles the translate button as the primary action', () => {
    const html = buildToolbarHtml(toolbarLabelsFor('zh-CN'))
    expect(html).toContain('#translate{background:#4d6bfe')
    expect(html).toContain('visibilitychange')
  })
})
