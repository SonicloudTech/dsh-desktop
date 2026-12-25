import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { expect, it, vi } from 'vitest'
import type { VoiceBubbleFrame, VoiceBubbleLocale } from '../src/voice-bubble-api.ts'
import { voiceBubbleLabels } from '../src/voice-bubble-locale.ts'

it('relabels active prompts without changing speech, provider notices or the hide deadline', () => {
  vi.useFakeTimers()
  const html = readFileSync(new URL('../renderer/voice-bubble.html', import.meta.url), 'utf8')
  const script = readFileSync(new URL('../renderer/voice-bubble.js', import.meta.url), 'utf8')
  const { window } = new JSDOM(html, { runScripts: 'outside-only' })
  try {
    let render!: (frame: VoiceBubbleFrame) => void
    let relabel!: (value: VoiceBubbleLocale) => void
    Object.defineProperty(window, 'dshVoiceBubble', { value: {
      onFrame: (handler: typeof render) => { render = handler },
      onLocale: (handler: typeof relabel) => { relabel = handler },
    } })
    window.eval(script)
    const text = window.document.getElementById('text')!
    const src = window.document.getElementById('src')!
    const locale = (id: VoiceBubbleLocale['id']) => { relabel({ id, labels: voiceBubbleLabels[id] }) }
    const frame: VoiceBubbleFrame = {
      phase: 'connecting', seq: 1, mode: 'translation', interim: 'test', finalText: '翻译', sourceText: 'translate',
      position: 'bottom-center', permissionDenied: false,
    }
    locale('zh-CN')
    render(frame)
    expect(text.textContent).toBe('正在聆听（翻译模式）…')
    locale('en')
    expect(text.textContent).toBe('Listening (translation mode)…')
    render({ ...frame, phase: 'listening' })
    locale('zh-CN')
    expect(text.textContent).toBe('test')
    render({ ...frame, phase: 'finished' })
    locale('en')
    expect(text.textContent).toBe('翻译')
    expect(src.textContent).toBe('translate')
    render({ ...frame, phase: 'finished', notice: 'provider message' })
    locale('zh-CN')
    expect(text.textContent).toBe('provider message')
    render({ ...frame, phase: 'finished', noticeKey: 'permissionActive', noticeHold: 'brief' })
    locale('en')
    expect(text.textContent).toBe('Accessibility is enabled.')
    render({ ...frame, phase: 'error', permissionDenied: true })
    expect(text.textContent).toContain('System Settings')
    vi.advanceTimersByTime(1700)
    locale('zh-CN')
    expect(text.textContent).toContain('系统设置')
    vi.advanceTimersByTime(100)
    locale('en')
    expect(text.textContent).toBe('')
    expect(window.document.getElementById('bubble-root')!.dataset.phase).toBe('idle')
  } finally {
    window.close()
    vi.useRealTimers()
  }
})
