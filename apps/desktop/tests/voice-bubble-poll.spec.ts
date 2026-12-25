import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startVoiceBubblePoll } from '../src/voice-bubble-poll.ts'
import type { DesktopWelcomeBackend, VoiceMouseProbe } from '../src/welcome-backend.ts'
import type { VoiceBubbleFrame } from '../src/voice-bubble-api.ts'
import type { VoiceBubbleWindow } from '../src/voice-bubble-window.ts'

const LISTENING: VoiceBubbleFrame = {
  phase: 'listening', seq: 0, mode: 'typing', interim: '你好', finalText: '', sourceText: '', position: 'bottom-right', permissionDenied: false,
}
const SETTLED: VoiceBubbleFrame = { ...LISTENING, phase: 'finished', interim: '', finalText: '你好。' }

describe('startVoiceBubblePoll', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function harness(probe: () => VoiceMouseProbe | undefined): {
    backend: DesktopWelcomeBackend
    update: ReturnType<typeof vi.fn>
    acquire: () => VoiceBubbleWindow
  } {
    const update = vi.fn()
    const bubble = { update } as unknown as VoiceBubbleWindow
    const acquire = vi.fn((): VoiceBubbleWindow => bubble)
    const backend = { voiceMouseProbe: async () => probe() } as unknown as DesktopWelcomeBackend
    return { backend, update, acquire }
  }
  const frameProbe = (frame: () => VoiceBubbleFrame | undefined): () => VoiceMouseProbe | undefined => () => {
    const bubble = frame()
    return bubble === undefined ? undefined : { bubble }
  }

  it('forwards distinct frames while a session runs, once per settled repeat', async () => {
    let frame: VoiceBubbleFrame | undefined = LISTENING
    const h = harness(frameProbe(() => frame))
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(h.update).toHaveBeenCalledTimes(1)
    expect(h.update).toHaveBeenLastCalledWith(LISTENING)
    frame = { ...LISTENING, interim: '你好呀' }
    await vi.advanceTimersByTimeAsync(150)
    expect(h.update).toHaveBeenCalledTimes(2)
    frame = SETTLED
    await vi.advanceTimersByTimeAsync(150)
    expect(h.update).toHaveBeenCalledTimes(3)
    expect(h.update).toHaveBeenLastCalledWith(SETTLED)
    // the settled frame repeats until the next session: forwarded once, then quiet
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.update).toHaveBeenCalledTimes(3)
    frame = { ...SETTLED, phase: 'connecting' }
    await vi.advanceTimersByTimeAsync(500)
    expect(h.update).toHaveBeenCalledTimes(4)
  })

  it('reports a typing-permission denial once per press, not per poll', async () => {
    let frame: VoiceBubbleFrame | undefined = { ...LISTENING, seq: 1, permissionDenied: true }
    const h = harness(frameProbe(() => frame))
    const denied = vi.fn()
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {}, denied)
    await vi.advanceTimersByTimeAsync(0)
    expect(denied).toHaveBeenCalledTimes(1)
    // The same press keeps polling its frames: the denial stays single-shot.
    frame = { ...LISTENING, seq: 1, permissionDenied: true, interim: '你好呀' }
    await vi.advanceTimersByTimeAsync(450)
    expect(denied).toHaveBeenCalledTimes(1)
    // The next press denies again: one more callback.
    frame = { ...LISTENING, seq: 2, permissionDenied: true }
    await vi.advanceTimersByTimeAsync(150)
    expect(denied).toHaveBeenCalledTimes(2)
    // A press after the permission was granted never fires it.
    frame = { ...LISTENING, seq: 3, permissionDenied: false }
    await vi.advanceTimersByTimeAsync(150)
    expect(denied).toHaveBeenCalledTimes(2)
  })

  it('retries failed deliveries without losing other key events or logging speech', async () => {
    const h = harness(() => ({ bubble: LISTENING, aiWake: { seq: 1, at: Date.now() } }))
    const wake = vi.fn()
    const log = vi.fn()
    const fail = () => { throw new Error(LISTENING.interim) }
    h.update.mockImplementationOnce(fail).mockImplementationOnce(fail)
    startVoiceBubblePoll(() => h.backend, h.acquire, wake, undefined, undefined, undefined, undefined, undefined, log)
    await vi.advanceTimersByTimeAsync(0)
    expect(wake).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(500)
    expect(h.update).toHaveBeenCalledTimes(3)
    expect(h.update).toHaveBeenLastCalledWith(LISTENING)
    expect(wake).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledOnce()
    expect(JSON.stringify(log.mock.calls)).not.toContain(LISTENING.interim)
  })

  it('ignores a late probe after the owner stops the poll', async () => {
    const h = harness(() => ({ bubble: LISTENING }))
    const poll = startVoiceBubblePoll(() => h.backend, h.acquire, () => {})
    poll.stop()
    await vi.advanceTimersByTimeAsync(100)
    expect(h.acquire).not.toHaveBeenCalled()
  })

  it('never opens the overlay without a real frame and survives a failing poll', async () => {
    let frame: VoiceBubbleFrame | undefined = undefined
    const h = harness(frameProbe(() => frame))
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {})
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.acquire).not.toHaveBeenCalled()
    frame = LISTENING
    await vi.advanceTimersByTimeAsync(500)
    expect(h.update).toHaveBeenCalledTimes(1)
    const failing = { voiceMouseProbe: async () => { throw new Error('offline') } } as unknown as DesktopWelcomeBackend
    let current: DesktopWelcomeBackend | undefined = failing
    const update = vi.fn()
    startVoiceBubblePoll(() => current, () => ({ update } as unknown as VoiceBubbleWindow), () => {})
    await vi.advanceTimersByTimeAsync(2000)
    expect(update).not.toHaveBeenCalled()
    current = undefined
    await vi.advanceTimersByTimeAsync(2000)
  })

  it('wakes on the first press after the startup baseline; repeats stay silent', async () => {
    // The host publishes a seq-0 baseline at startup; the poll adopts it silently.
    let seq = 0
    const wake = vi.fn()
    const h = harness(() => ({ aiWake: { seq, at: seq === 0 ? 0 : Date.now() } }))
    startVoiceBubblePoll(() => h.backend, h.acquire, wake)
    await vi.advanceTimersByTimeAsync(0)
    expect(wake).not.toHaveBeenCalled()
    // The first real press wakes immediately: locks out the regression where
    // the first press was consumed as the baseline instead of waking.
    seq = 1
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(1)
    // A repeat with the same counter wakes nothing further.
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(1)
    seq = 2
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(2)
  })

  it('treats a lower counter as a Host restart: re-baselines silently, the next press wakes', async () => {
    let seq = 2
    const wake = vi.fn()
    const h = harness(() => ({ aiWake: { seq, at: Date.now() } }))
    startVoiceBubblePoll(() => h.backend, h.acquire, wake)
    await vi.advanceTimersByTimeAsync(0)
    // A fresh frame first seen after this poll started wakes once.
    expect(wake).toHaveBeenCalledTimes(1)
    // A Host restart resets the counter: re-baseline, not a wake.
    seq = 0
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(1)
    seq = 1
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(2)
  })

  it('opens the link once per fresh counter; repeats and restart resets stay silent', async () => {
    // The M-key link projection follows the wake counter's contract, plus the URL.
    let seq = 0
    const opened: string[] = []
    const h = harness(() => ({
      linkWake: { seq, at: seq === 0 ? 0 : Date.now(), url: `https://example.com/${String(seq)}` },
    }))
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {}, () => {}, () => {},
      (url) => { opened.push(url) })
    await vi.advanceTimersByTimeAsync(0)
    // The startup baseline opens nothing.
    expect(opened).toEqual([])
    seq = 1
    await vi.advanceTimersByTimeAsync(150)
    expect(opened).toEqual(['https://example.com/1'])
    // The same press keeps polling: no second open.
    await vi.advanceTimersByTimeAsync(150)
    expect(opened).toEqual(['https://example.com/1'])
    // A Host restart resets the counter: re-baseline without replaying the URL.
    seq = 0
    await vi.advanceTimersByTimeAsync(150)
    expect(opened).toEqual(['https://example.com/1'])
    seq = 1
    await vi.advanceTimersByTimeAsync(150)
    expect(opened).toEqual(['https://example.com/1', 'https://example.com/1'])
  })

  it('still reports a denial after a Host restart resets the press counter', async () => {
    let frame: VoiceBubbleFrame | undefined = { ...LISTENING, seq: 3, permissionDenied: true }
    const h = harness(frameProbe(() => frame))
    const denied = vi.fn()
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {}, denied)
    await vi.advanceTimersByTimeAsync(0)
    expect(denied).toHaveBeenCalledTimes(1)
    // The Host restarts: the counter resets below the recorded one and the new
    // run's first denial must still report, not be eaten by the old baseline.
    frame = { ...LISTENING, seq: 1, permissionDenied: true }
    await vi.advanceTimersByTimeAsync(150)
    expect(denied).toHaveBeenCalledTimes(2)
    // The same press keeps polling: still one callback.
    await vi.advanceTimersByTimeAsync(300)
    expect(denied).toHaveBeenCalledTimes(2)
  })

  it('skips a stale wake frame first seen after a desktop relaunch', async () => {
    // A frame pressed long before this poll started must not wake; its seq
    // still becomes the baseline, so the next fresh press wakes.
    let seq = 5
    let at = Date.now() - 60_000
    const wake = vi.fn()
    const h = harness(() => ({ aiWake: { seq, at } }))
    startVoiceBubblePoll(() => h.backend, h.acquire, wake)
    await vi.advanceTimersByTimeAsync(0)
    expect(wake).not.toHaveBeenCalled()
    seq = 6
    at = Date.now()
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(1)
  })

  it('wakes even while no bubble frame is presentable', async () => {
    let seq = 0
    const wake = vi.fn()
    const h = harness(() => ({ aiWake: { seq, at: seq === 0 ? 0 : Date.now() } }))
    startVoiceBubblePoll(() => h.backend, h.acquire, wake)
    await vi.advanceTimersByTimeAsync(0)
    expect(wake).not.toHaveBeenCalled()
    expect(h.acquire).not.toHaveBeenCalled()
    seq = 1
    await vi.advanceTimersByTimeAsync(150)
    expect(wake).toHaveBeenCalledTimes(1)
    expect(h.acquire).not.toHaveBeenCalled()
  })

  it('stop ends the loop', async () => {
    const h = harness(frameProbe(() => LISTENING))
    const poll = startVoiceBubblePoll(() => h.backend, h.acquire, () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(h.update).toHaveBeenCalledTimes(1)
    poll.stop()
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.update).toHaveBeenCalledTimes(1)
  })

  it('delivers word phases once per counter rise; restart resets re-baseline', async () => {
    // Word conversions run minutes, so the phases ride a plain counter —
    // no freshness window — and each rise delivers exactly one callback.
    let word: { seq: number; at: number; phase: 'converting' | 'done' | 'failed'; path?: string; filename?: string; saveDir?: string } | undefined
    const delivered: string[] = []
    const h = harness(() => ({ ...word === undefined ? {} : { wordProgress: word } }))
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {}, () => {}, () => {}, () => {},
      (progress) => { delivered.push(progress.phase) })
    await vi.advanceTimersByTimeAsync(0)
    expect(delivered).toEqual([])
    word = { seq: 1, at: Date.now(), phase: 'converting' }
    await vi.advanceTimersByTimeAsync(150)
    word = { seq: 2, at: Date.now(), phase: 'done', path: 'C:/tmp/t.docx', filename: 't.docx', saveDir: 'C:/dest' }
    await vi.advanceTimersByTimeAsync(150)
    expect(delivered).toEqual(['converting', 'done'])
    // A Host restart resets the counter: re-baseline without replaying.
    word = { seq: 1, at: Date.now(), phase: 'converting' }
    await vi.advanceTimersByTimeAsync(150)
    expect(delivered).toEqual(['converting', 'done'])
  })

  it('delivers a fresh host notice once and skips a stale one', async () => {
    let notice: { seq: number; at: number; kind: 'signin-required' | 'helper-failed' } | undefined
    const shown: string[] = []
    const h = harness(() => ({ ...notice === undefined ? {} : { notice } }))
    startVoiceBubblePoll(() => h.backend, h.acquire, () => {}, () => {}, () => {}, () => {}, () => {},
      (kind) => { shown.push(kind) })
    await vi.advanceTimersByTimeAsync(0)
    expect(shown).toEqual([])
    // Stale (a pre-relaunch frame): baselined, not shown.
    notice = { seq: 3, at: Date.now() - 60_000, kind: 'helper-failed' }
    await vi.advanceTimersByTimeAsync(150)
    expect(shown).toEqual([])
    // Fresh: shown once.
    notice = { seq: 4, at: Date.now(), kind: 'signin-required' }
    await vi.advanceTimersByTimeAsync(150)
    expect(shown).toEqual(['signin-required'])
  })
})
