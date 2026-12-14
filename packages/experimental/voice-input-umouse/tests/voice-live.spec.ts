import { describe, expect, it, vi } from 'vitest'
import { createVoiceLiveTracker } from '../src/voice-live'
import type { VoiceLiveInternals } from '../src/voice-live'

/** Deterministic clock-and-timer seam capturing scheduled flushes. */
function harness() {
  let now = 0
  const pending: Array<{ at: number; fn: () => void; cancelled: boolean }> = []
  const internals: VoiceLiveInternals = {
    now: () => now,
    schedule: (ms, fn) => {
      const entry = { at: now + ms, fn, cancelled: false }
      pending.push(entry)
      return () => { entry.cancelled = true }
    },
  }
  const fire = (): void => {
    const due = pending.filter(entry => !entry.cancelled && entry.at <= now)
    for (const entry of due) {
      entry.cancelled = true
      entry.fn()
    }
  }
  const advance = (ms: number): void => {
    now += ms
    fire()
  }
  return { internals, advance, pending }
}

describe('createVoiceLiveTracker', () => {
  it('stamps each press with a distinct seq so identical settled frames stay distinguishable', () => {
    const tracker = createVoiceLiveTracker(() => {})
    expect(tracker.voice.seq).toBe(0)
    tracker.onKey('speech')
    const first = tracker.voice.seq
    expect(first).toBeGreaterThan(0)
    tracker.onState('failed')
    // A second press that fails inside one poll gap lands on a frame whose
    // every other field matches; only seq moves.
    tracker.onKey('speech')
    tracker.onState('failed')
    expect(tracker.voice.seq).toBe(first + 1)
    // Key-release callbacks carry null and must not bump the counter.
    tracker.onKey(null)
    expect(tracker.voice.seq).toBe(first + 1)
  })

  it('folds a typing session through its full lifecycle', () => {
    const notify = vi.fn()
    const tracker = createVoiceLiveTracker(notify)
    tracker.onKey('speech')
    expect(tracker.voice.phase).toBe('connecting')
    expect(tracker.voice.mode).toBe('typing')
    tracker.onState('connected')
    expect(tracker.voice.phase).toBe('listening')
    tracker.onText('intermediate', '你好')
    tracker.onText('intermediate', '你好呀')
    expect(tracker.voice.interim).toBe('你好呀')
    tracker.onText('final', '你好呀。')
    expect(tracker.voice.finalText).toBe('你好呀。')
    expect(tracker.voice.interim).toBe('')
    tracker.onText('final', '第二句。')
    expect(tracker.voice.finalText).toBe('你好呀。第二句。')
    tracker.onState('finished')
    expect(tracker.voice.phase).toBe('finished')
  })

  it('accumulates source and translated text separately in translation mode', () => {
    const tracker = createVoiceLiveTracker(() => {})
    tracker.onKey('translation')
    expect(tracker.voice.mode).toBe('translation')
    tracker.onState('connected')
    tracker.onText('final', '今天天气很好，', 'The weather is nice, ')
    tracker.onText('final', '我们去公园散步吧', 'let us take a walk.')
    expect(tracker.voice.sourceText).toBe('今天天气很好，我们去公园散步吧')
    expect(tracker.voice.finalText).toBe('The weather is nice, let us take a walk.')
    tracker.onState('finished')
    expect(tracker.voice.phase).toBe('finished')
  })

  it('an orphaned translation final lands on sourceText only', () => {
    const tracker = createVoiceLiveTracker(() => {})
    tracker.onKey('translation')
    tracker.onText('final', '没有译文的一句')
    expect(tracker.voice.sourceText).toBe('没有译文的一句')
    expect(tracker.voice.finalText).toBe('')
  })

  it('maps terminal states and error reports onto bubble phases', () => {
    const tracker = createVoiceLiveTracker(() => {})
    tracker.onKey('speech')
    tracker.onState('failed')
    expect(tracker.voice.phase).toBe('error')
    tracker.onKey('speech')
    tracker.onState('cancelled')
    expect(tracker.voice.phase).toBe('finished')
    tracker.onKey('speech')
    tracker.onError()
    expect(tracker.voice.phase).toBe('error')
  })

  it('ignores non-session keys and resets per-session text on begin', () => {
    const tracker = createVoiceLiveTracker(() => {})
    tracker.onKey('m')
    expect(tracker.voice.phase).toBe('idle')
    tracker.onKey(null)
    expect(tracker.voice.phase).toBe('idle')
    tracker.onKey('speech')
    tracker.onText('final', '上一轮。')
    tracker.onState('finished')
    tracker.onKey('speech')
    expect(tracker.voice.interim).toBe('')
    expect(tracker.voice.finalText).toBe('')
    expect(tracker.voice.sourceText).toBe('')
    expect(tracker.voice.phase).toBe('connecting')
  })

  it('notifies phase and final changes immediately, interims throttled with one trailing flush', () => {
    const h = harness()
    const notify = vi.fn()
    const tracker = createVoiceLiveTracker(notify, h.internals)
    tracker.onKey('speech')
    expect(notify).toHaveBeenCalledTimes(1)
    tracker.onState('connected')
    expect(notify).toHaveBeenCalledTimes(2)
    tracker.onText('intermediate', '你')
    tracker.onText('intermediate', '你好')
    tracker.onText('intermediate', '你好呀')
    // leading notify only; the trailing flush waits inside the 200ms window
    expect(notify).toHaveBeenCalledTimes(3)
    h.advance(200)
    expect(notify).toHaveBeenCalledTimes(4)
    tracker.onText('final', '你好呀。')
    expect(notify).toHaveBeenCalledTimes(5)
    // a fresh interim after the window notifies immediately again
    h.advance(250)
    tracker.onText('intermediate', '新句')
    expect(notify).toHaveBeenCalledTimes(6)
  })

  it('suppresses the trailing flush when nothing new arrived', () => {
    const h = harness()
    const notify = vi.fn()
    const tracker = createVoiceLiveTracker(notify, h.internals)
    tracker.onKey('speech')
    expect(notify).toHaveBeenCalledTimes(1)
    h.advance(500)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('dispose cancels a pending trailing flush', () => {
    const h = harness()
    const notify = vi.fn()
    const tracker = createVoiceLiveTracker(notify, h.internals)
    tracker.onText('intermediate', '你')
    // leading notify opened the 200ms window; a second interim inside it
    // schedules the trailing flush that dispose must now cancel
    tracker.onText('intermediate', '你好')
    expect(notify).toHaveBeenCalledTimes(1)
    tracker.dispose()
    h.advance(500)
    expect(notify).toHaveBeenCalledTimes(1)
  })
})
