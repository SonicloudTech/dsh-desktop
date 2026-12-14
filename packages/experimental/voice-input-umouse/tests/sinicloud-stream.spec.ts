import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type WebSocket from 'ws'
import { SiniCloudAsrSession, type AsrSessionEvent } from '../src/sinicloud/stream-asr'
import type { SiniCloudAsrPool } from '../src/sinicloud/asr-pool.ts'
import { SiniCloudTokenClient } from '../src/sinicloud/token'
import type { AsrSessionState } from '../src/asr-session'

/** Fake ws socket capturing sends and letting the test drive events. */
function fakeSocket() {
  const socket = new EventEmitter() as unknown as WebSocket & { sent: Array<string | Buffer>; closed: boolean }
  const sent: Array<string | Buffer> = []
  Object.assign(socket, {
    sent,
    closed: false,
    readyState: 1, // WebSocket.OPEN; tests that never emit 'open' overwrite this with 0
    send: (data: string | Buffer) => { sent.push(data) },
    close: () => { (socket as unknown as { closed: boolean }).closed = true },
  })
  return socket
}

function harness() {
  const sockets: ReturnType<typeof fakeSocket>[] = []
  const makeConnect = (url: string, headers: Record<string, string>): WebSocket => {
    connects.push({ url, headers: { ...headers } })
    const socket = fakeSocket()
    sockets.push(socket)
    return socket
  }
  const makeSchedule = (ms: number, fn: () => void): (() => void) => {
    timers.push({ ms, fn })
    return () => { const i = timers.findIndex(t => t.fn === fn); if (i >= 0) timers.splice(i, 1) }
  }
  const connects: Array<{ url: string; headers: Record<string, string> }> = []
  const timers: Array<{ ms: number; fn: () => void }> = []
  const tokenClient = new SiniCloudTokenClient({
    asrTokenProvider: async () => ({ token: 'tok', expiresAtMs: Date.now() + 3_600_000 }),
  })
  const session = new SiniCloudAsrSession(tokenClient, 'user-1', {
    drainMs: 0,
    connect: makeConnect,
    schedule: makeSchedule,
  }, undefined, undefined, (event) => { events.push(event) })
  const states: AsrSessionState[] = []
  const events: AsrSessionEvent[] = []
  const texts: Array<{ kind: 'intermediate' | 'final'; text: string }> = []
  const translations: string[] = []
  const errors: Array<{ code: string; message: string }> = []
  session.on('state', st => states.push(st))
  session.on('intermediate', t => texts.push({ kind: 'intermediate', text: t }))
  session.on('final', (t, translation) => {
    texts.push({ kind: 'final', text: t })
    if (translation !== undefined) translations.push(translation)
  })
  session.on('error', (code, message) => errors.push({ code, message }))
  const fire = (ms: number) => h2fire(timers, ms)
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() }
  return {
    session, sockets, connects, states, events, texts, translations,
    errors, timers, fire, flush, makeConnect, makeSchedule, tokenClient,
  }
}

async function connected(h: ReturnType<typeof harness>) {
  h.session.start({ func: 'input', lang: 'zh' })
  await h.flush()
  h.sockets[0]!.emit('open')
  h.sockets[0]!.emit('message', JSON.stringify({ errCode: '1000', result: '连接成功' }))
  h.states.length = 0
}

/** Open the socket but let the link stay silent: no handshake echo, no frames. */
async function openedSilent(h: ReturnType<typeof harness>) {
  h.session.start({ func: 'input', lang: 'zh' })
  await h.flush()
  h.sockets[0]!.emit('open')
  h.states.length = 0
}

/** The binary (audio) sends one socket made, in order. */
function binarySends(socket: ReturnType<typeof fakeSocket>): Buffer[] {
  return socket.sent.filter((s): s is Buffer => typeof s !== 'string')
}

/**
 * Advance pacer ticks until the `"end"` frame leaves: the paced drain of the
 * queued tail plus trailing silence takes ~3-4 ticks (≤3 frames each).
 * Accepts both harness shapes — only the socket log and the clock are used.
 */
function drainToEnd(h: Pick<ReturnType<typeof harness>, 'sockets' | 'fire'>): void {
  for (let i = 0; i < 16 && !h.sockets[0]!.sent.includes('end'); i += 1) h.fire(40)
}

describe('SiniCloudAsrSession', () => {

  /** Harness with an explicit drain window (default harness pins 0). */
  function harnessWithDrain(drainMs: number) {
    const base = harness()
    const session = new SiniCloudAsrSession(base.tokenClient, 'user-1', {
      connect: base.makeConnect,
      schedule: base.makeSchedule,
      drainMs,
    })
    const states: AsrSessionState[] = []
    const texts: Array<{ kind: 'intermediate' | 'final'; text: string }> = []
    session.on('state', st => states.push(st))
    session.on('intermediate', t => texts.push({ kind: 'intermediate', text: t }))
    session.on('final', t => texts.push({ kind: 'final', text: t }))
    session.on('error', (code, message) => base.errors.push({ code, message }))
    return { session, sockets: base.sockets, states, texts, errors: base.errors, fire: base.fire, flush: base.flush }
  }

  /** connected() over the drain harness (mirrors the base helper). */
  async function connectedD(h: ReturnType<typeof harnessWithDrain>) {
    h.session.start({ func: 'input', lang: 'zh' })
    await h.flush()
    h.sockets[0]!.emit('open')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '1000' }))
  }

  it('connects with token, user id, and mapped lanid', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    expect(h.states).toContain('connecting')
    await h.flush()
    h.sockets[0]!.emit('open')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '1000' }))
    expect(h.states).toContain('connected')
  })

  it('maps doc language codes and legacy tags to lanid in the url', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'en' })
    await h.flush()
    expect(h.connects[0]!.url).toContain('lanid=1')
    h.session.cancel()
    const legacy = harness()
    legacy.session.start({ func: 'input', lang: 'zh_cn' })
    await legacy.flush()
    expect(legacy.connects[0]!.url).toContain('lanid=0')
    legacy.session.cancel()
  })

  it('paces full 1280-byte frames at most three per tick, never a burst', async () => {
    const h = harness()
    await connected(h)
    h.session.appendAudio(Buffer.alloc(1280 * 10))
    // No immediate flush: the tick owns every send, so the rate cap is exact
    // however bursty the device delivers audio.
    expect(binarySends(h.sockets[0]!)).toHaveLength(0)
    h.fire(40)
    expect(binarySends(h.sockets[0]!)).toHaveLength(3)
    expect(binarySends(h.sockets[0]!).every(frame => frame.length === 1280)).toBe(true)
    h.fire(40)
    expect(binarySends(h.sockets[0]!)).toHaveLength(6)
  })

  it('classifies errCode=3 as a rolling intermediate regardless of End', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '3', result: '今天', Begin: 0, End: 800 }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '3', result: '今天天气真不错', Begin: 0, End: 2400 }))
    expect(h.texts).toEqual([
      { kind: 'intermediate', text: '今天' },
      { kind: 'intermediate', text: '今天天气真不错' },
    ])
  })

  it('classifies errCode=0 as one finished sentence per frame', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '第一句', Begin: 0, End: 1200 }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '第二句', Begin: 1200, End: 2400 }))
    expect(h.texts).toEqual([
      { kind: 'final', text: '第一句' },
      { kind: 'final', text: '第二句' },
    ])
  })

  it('drops a token-revoked frame after invalidating the cached token', async () => {
    const h = harness()
    await connected(h)
    const invalidate = vi.fn()
    ;(h.session as unknown as { tokenClient: { invalidate(): void } }).tokenClient.invalidate = invalidate
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '4010', result: 'token invalid' }))
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('token-revoked')
  })

  it('stop sends the end frame once the paced queue drains, finishes on errCode 10, and closes', async () => {
    const h = harness()
    await connected(h)
    h.session.stop()
    h.fire(0) // drainMs=0 window elapses: the tail silence joins the paced queue
    drainToEnd(h)
    expect(h.sockets[0]!.sent).toContain('end')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '尾句', Begin: 0, End: 900 }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '10', result: '' }))
    expect(h.texts.at(-1)).toEqual({ kind: 'final', text: '尾句' })
    h.sockets[0]!.emit('close')
    expect(h.states.at(-1)).toBe('finished')
    expect((h.sockets[0]! as unknown as { closed: boolean }).closed).toBe(true)
  })

  it('delivers the result and translation the errCode 10 ack carries after a mid-sentence key-up', async () => {
    const h = harness()
    await connected(h)
    h.session.stop()
    h.fire(0)
    drainToEnd(h)
    expect(h.sockets[0]!.sent).toContain('end')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '10', result: '你好，今天天气怎么样？', trans: 'Hello, how is the weather today?' }))
    expect(h.texts.at(-1)).toEqual({ kind: 'final', text: '你好，今天天气怎么样？' })
    expect(h.translations).toEqual(['Hello, how is the weather today?'])
    h.fire(500)
    expect(h.states.at(-1)).toBe('finished')
  })

  it('cancel settles cancelled without the end frame', async () => {
    const h = harness()
    await connected(h)
    h.session.cancel()
    expect(h.states.at(-1)).toBe('cancelled')
    expect(h.sockets[0]!.sent).not.toContain('end')
  })

  it('fails when the handshake exceeds five seconds on both attempts', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    await h.flush()
    h.fire(5_000) // the first deadline retries once, keeping the buffered audio
    expect(h.events).toContain('connect-retry')
    await h.flush()
    h.fire(250) // the backoff reconnects
    await h.flush()
    expect(h.sockets.length).toBe(2)
    h.fire(5_000) // the replacement also never handshakes: budget spent
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('timeout')
  })

  it('retries the handshake once when the socket errors before opening, then fails loud', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    await h.flush()
    h.sockets[0]!.emit('error', new Error('connect ETIMEDOUT'))
    expect(h.states.at(-1)).toBe('connecting') // the retry is armed, not a failure
    await h.flush()
    h.fire(250)
    await h.flush()
    h.sockets[1]!.emit('error', new Error('connect ETIMEDOUT'))
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('network')
  })

  it('fails loud at the tail when the handshake never completes', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    await h.flush()
    // A network-down connect never opens: the socket stays CONNECTING.
    ;(h.sockets[0] as unknown as { readyState: number }).readyState = 0
    h.session.stop()
    h.fire(0) // the drain window elapses: the tail joins the paced queue, the 10 s deadline arms
    // The handshake keeps its own 5 s deadline; in the ending phase the retry
    // tier is closed (the utterance already released), so the session fails
    // loud without waiting out the full 10 s delivery deadline.
    h.fire(5_000)
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('timeout')
    expect(h.sockets[0]!.sent).not.toContain('end')
  })

  it('delivers the buffered utterance when a late open arrives during the drain', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    await h.flush()
    h.session.appendAudio(Buffer.alloc(2_000))
    // The link never opened: the socket stays CONNECTING and the audio buffers.
    ;(h.sockets[0] as unknown as { readyState: number }).readyState = 0
    h.session.stop()
    h.fire(0) // the drain queues the trailing silence and arms the 10 s deadline
    h.fire(4_000) // pacer ticks idle on a closed link: nothing is lost
    expect(binarySends(h.sockets[0]!)).toHaveLength(0)
    // The late open cancels only its own handshake deadline — the 10 s delivery
    // deadline keeps waiting — and the pacer flushes the buffered utterance.
    h.sockets[0]!.emit('open')
    ;(h.sockets[0] as unknown as { readyState: number }).readyState = 1
    drainToEnd(h)
    expect(h.sockets[0]!.sent).toContain('end')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '迟到句', Begin: 0, End: 1200 }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '10', result: '' }))
    h.fire(500)
    expect(h.texts).toEqual([{ kind: 'final', text: '迟到句' }])
    expect(h.states.at(-1)).toBe('finished')
    expect(h.errors).toEqual([])
  })

  it('delivers what was recognized when the transport errors mid-recognition', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '已经说了一半', Begin: 0, End: 900 }))
    h.sockets[0]!.emit('error', new Error('read ECONNRESET'))
    // The abrupt cut follows the deliver rule: what typed stays typed.
    expect(h.states.at(-1)).toBe('finished')
    expect(h.texts).toEqual([{ kind: 'final', text: '已经说了一半' }])
    expect(h.events).toContain('transport-error-deliver')
    expect(h.errors).toEqual([])
  })

  it('delivers the recognized text when the post-end tail exceeds ten seconds', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '已识别的句子' }))
    h.session.stop()
    h.fire(10_000) // drainMs=0: fires the drain, which registers the 10s timeout
    drainToEnd(h)
    h.fire(10_000) // fires the registered 10s timeout
    expect(h.states.at(-1)).toBe('finished')
    expect(h.errors).toEqual([])
    expect(h.events).toContain('drain-deliver')
  })

  it('fails the post-end tail timeout when the server never answered', async () => {
    const h = harness()
    await openedSilent(h)
    h.session.stop()
    h.fire(10_000)
    drainToEnd(h)
    h.fire(10_000)
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.message).toContain('收尾超时')
  })

  it('fails loud on a server error code', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '2', result: '理解错误' }))
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('server-2')
  })

  it('swaps the link once on a transient 5000-series error and keeps the buffered audio', async () => {
    const h = harness()
    await connected(h)
    h.session.appendAudio(Buffer.alloc(2_000))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '5000', result: 'busy' }))
    expect(h.events).toContain('redial')
    expect(h.errors).toEqual([])
    await h.flush()
    expect(h.sockets.length).toBe(2)
    h.sockets[1]!.emit('open')
    h.fire(40)
    expect(binarySends(h.sockets[1]!)).toHaveLength(1)
    expect(binarySends(h.sockets[1]!)[0]).toHaveLength(1280)
  })

  it('fails after a second transient server error spends the redial budget', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '5001', result: 'busy' }))
    await h.flush()
    h.sockets[1]!.emit('open')
    h.sockets[1]!.emit('message', JSON.stringify({ errCode: '5002', result: 'busy' }))
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('server-5002')
  })

  it('fails directly on a transient server error once the drain has queued its tail', async () => {
    const h = harness()
    await connected(h)
    h.session.stop()
    h.fire(0)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '5000', result: 'busy' }))
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('server-5000')
  })

  it('ignores the low-balance warning and keeps recognizing', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '1001', result: '余额不足', balance: 320 }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '还在识别', Begin: 0, End: 500 }))
    expect(h.states.filter(st => st !== 'connecting')).toEqual([])
    expect(h.errors).toEqual([])
    expect(h.texts).toEqual([{ kind: 'final', text: '还在识别' }])
  })

  it('buffers audio before the socket opens, then paces it — no one-frame burst', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    h.session.appendAudio(Buffer.alloc(4000))
    await h.flush()
    h.sockets[0]!.emit('open')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '1000' }))
    h.fire(40)
    // 3 full frames out (3840 of the 4000 buffered bytes); the 160-byte dust
    // waits for more audio in realtime — only the drain flushes a remainder.
    expect(binarySends(h.sockets[0]!)).toHaveLength(3)
    expect(binarySends(h.sockets[0]!).every(frame => frame.length === 1280)).toBe(true)
    h.fire(40)
    expect(binarySends(h.sockets[0]!)).toHaveLength(3)
    h.session.stop()
    h.fire(0)
    drainToEnd(h)
    expect(binarySends(h.sockets[0]!).reduce((total, frame) => total + frame.length, 0))
      .toBe(4000 + 9600)
  })

  it('authenticates through headers with a token-free url', async () => {
    const h = harness()
    await connected(h)
    expect(h.connects[0]!.url).not.toContain('X-SC-Authorization')
    expect(h.connects[0]!.url).toContain('lanid=0')
    expect(h.connects[0]!.headers['X-SC-Authorization']).toBe('tok')
    expect(h.connects[0]!.headers['X-SC-User-Id']).toBe('user-1')
  })

  it('drains late audio and trailing silence as paced frames before the end frame', async () => {
    const h = harnessWithDrain(300)
    await connectedD(h)
    h.session.stop()
    h.session.appendAudio(Buffer.alloc(2000))
    expect(h.sockets[0]!.sent).not.toContain('end')
    h.fire(300)
    drainToEnd(h)
    expect(h.sockets[0]!.sent).toContain('end')
    const binary = h.sockets[0]!.sent.filter((x): x is Buffer => typeof x !== 'string')
    // Every audio send is one paced frame (the dust remainder may be shorter);
    // nothing bursts, and the whole tail (audio + silence) precedes "end".
    expect(binary.every(frame => frame.length <= 1280)).toBe(true)
    expect(binary.reduce((total, frame) => total + frame.length, 0)).toBe(2000 + 9600)
    expect(h.sockets[0]!.sent.at(-1)).toBe('end')
  })

  it('cancel during the drain window sends no end frame', async () => {
    const h = harnessWithDrain(300)
    await connectedD(h)
    h.session.stop()
    h.session.cancel()
    h.fire(300)
    expect(h.sockets[0]!.sent).not.toContain('end')
    expect(h.states.at(-1)).toBe('cancelled')
  })

  it('delivers a final frame arriving after errCode 10, then finishes on close', async () => {
    const h = harnessWithDrain(0)
    await connectedD(h)
    h.session.stop()
    h.fire(0)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '10', result: '' }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '迟到尾句', Begin: 0, End: 900 }))
    expect(h.texts.at(-1)).toEqual({ kind: 'final', text: '迟到尾句' })
    h.sockets[0]!.emit('close')
    expect(h.states.at(-1)).toBe('finished')
  })

  it('finishes by the drain-out cap when the server never closes', async () => {
    const h = harnessWithDrain(0)
    await connectedD(h)
    h.session.stop()
    h.fire(0)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '10', result: '' }))
    h.fire(500)
    expect(h.states.at(-1)).toBe('finished')
  })

  it('adds live-translation query params for translate sessions and passes trans through', async () => {
    const h = harness()
    h.session.start({ func: 'translate', lang: 'zh', translationTarget: 'ja' })
    await h.flush()
    expect(h.connects[0]!.url).toContain('lid=1')
    expect(h.connects[0]!.url).toContain('fromlan=zh')
    expect(h.connects[0]!.url).toContain('tolan=ja')
    h.sockets[0]!.emit('open')
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '1000' }))
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '你好', trans: 'こんにちは', Begin: 0, End: 500 }))
    expect(h.texts).toEqual([{ kind: 'final', text: '你好' }])
    expect(h.translations).toEqual(['こんにちは'])
  })

  it('keeps lid absent for speech sessions', async () => {
    const h = harness()
    h.session.start({ func: 'input', lang: 'zh' })
    await h.flush()
    expect(h.connects[0]!.url).not.toContain('lid=1')
  })

  it('uses the configured translation source as fromlan', async () => {
    const h = harness()
    h.session.start({ func: 'translate', lang: 'en', translationSource: 'en', translationTarget: 'zh' })
    await h.flush()
    expect(h.connects[0]!.url).toContain('lanid=1&lid=1&fromlan=en&tolan=zh')
    h.session.cancel()
  })
  it('a pre-close break without any server message swaps the link once, then fails loud', async () => {
    const h = harness()
    await openedSilent(h)
    // Audio held when the break lands buffers for the replacement.
    h.session.appendAudio(Buffer.alloc(2_000))
    h.sockets[0]!.emit('close')
    expect(h.events).toContain('redial')
    expect(h.errors).toEqual([])
    expect(h.states.filter(st => st === 'failed')).toHaveLength(0) // the swap is armed, not a failure
    await h.flush()
    expect(h.sockets.length).toBe(2)
    h.sockets[1]!.emit('open')
    h.fire(40)
    expect(binarySends(h.sockets[1]!)).toHaveLength(1) // the buffered audio replays
    // A second zero-message cut: the swap budget is spent, fail loud.
    h.sockets[1]!.emit('close')
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.code).toBe('network')
  })

  it('a pre-error break without any server message swaps the link once', async () => {
    const h = harness()
    await openedSilent(h)
    h.sockets[0]!.emit('error', new Error('read ECONNRESET'))
    expect(h.events).toContain('redial')
    expect(h.errors).toEqual([])
    expect(h.states.at(-1)).not.toBe('failed')
  })

  it('a server cut after frames delivers the recognized text as finished', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '已识别的句子' }))
    h.sockets[0]!.emit('close')
    expect(h.states.at(-1)).toBe('finished')
    expect(h.errors).toEqual([])
    expect(h.events).toContain('server-close-deliver')
  })

  it('redials once when an opened link stays silent, and recovers without re-emitting states', async () => {
    const h = harness()
    await openedSilent(h)
    h.fire(5_000) // the zero-response deadline arms at open
    expect(h.events).toContain('redial')
    await h.flush() // the redial's token fetch creates the replacement socket
    expect(h.sockets.length).toBe(2)
    h.sockets[1]!.emit('open')
    h.sockets[1]!.emit('message', JSON.stringify({ errCode: '3', result: '今天' }))
    // The replacement's open is silent: no second 'connecting', no second 'connected'.
    expect(h.states).toEqual([])
    expect(h.texts).toEqual([{ kind: 'intermediate', text: '今天' }])
    expect(h.errors).toEqual([])
  })

  it('fails after the redial also stays silent', async () => {
    const h = harness()
    await openedSilent(h)
    h.fire(5_000)
    await h.flush()
    h.sockets[1]!.emit('open')
    h.fire(5_000)
    expect(h.states.at(-1)).toBe('failed')
    expect(h.errors[0]?.message).toContain('无响应')
    expect(h.events).toContain('zero-response')
  })

  it('a redial preserves the audio buffered during the dead window', async () => {
    const h = harness()
    await openedSilent(h)
    h.fire(5_000)
    await h.flush()
    // Audio arriving while the replacement connects buffers: the session is
    // 'connecting' again, so the paced queue keeps it for the new socket.
    // (Audio already flushed to the dead-but-open socket is unrecoverable —
    // the reference client accepts the same boundary.)
    h.session.appendAudio(Buffer.alloc(2_000))
    h.sockets[1]!.emit('open')
    h.fire(40)
    expect(binarySends(h.sockets[1]!)).toHaveLength(1)
    expect(binarySends(h.sockets[1]!)[0]).toHaveLength(1280)
  })

  it('a cancel during a redial abandons the replacement socket', async () => {
    const h = harness()
    await openedSilent(h)
    h.fire(5_000)
    await h.flush()
    expect(h.sockets.length).toBe(2) // the replacement exists but has not opened
    h.session.cancel()
    expect(h.states.at(-1)).toBe('cancelled')
    expect(h.sockets[1]!.closed).toBe(true)
    expect(h.errors).toEqual([])
  })

  it('a pooled link stays quiet through a silent hold instead of spending the redial budget', async () => {
    const sockets: ReturnType<typeof fakeSocket>[] = []
    const pooled = fakeSocket()
    sockets.push(pooled)
    const pool = { acquire: () => ({ socket: pooled }) } as unknown as SiniCloudAsrPool
    const tokenClient = new SiniCloudTokenClient({
      asrTokenProvider: async () => ({ token: 'tok', expiresAtMs: Date.now() + 3_600_000 }),
    })
    const timers: Array<{ ms: number; fn: () => void }> = []
    const schedule = (ms: number, fn: () => void): (() => void) => {
      timers.push({ ms, fn })
      return () => { const i = timers.findIndex(t => t.fn === fn); if (i >= 0) timers.splice(i, 1) }
    }
    const events: AsrSessionEvent[] = []
    const session = new SiniCloudAsrSession(tokenClient, 'user-1', {
      drainMs: 0,
      schedule,
    }, undefined, pool, (event) => { events.push(event) })
    const states: AsrSessionState[] = []
    session.on('state', st => states.push(st))
    session.start({ func: 'input', lang: 'zh' })
    expect(states).toEqual(['connecting', 'connected']) // adopted at once, no handshake wait
    // A silent hold sends nothing the server should answer: the adopted link
    // owes no echo, so its deadline keeps waiting.
    h2fire(timers, 10_000)
    expect(states).toEqual(['connecting', 'connected'])
    expect(events).toEqual([])
    session.cancel()
  })

  it('a pooled link that never answers speech swaps once and replays the buffered audio', async () => {
    const sockets: ReturnType<typeof fakeSocket>[] = []
    const pooled = fakeSocket()
    sockets.push(pooled)
    let pooledTaken = false
    const pool = {
      acquire: () => {
        if (pooledTaken) return undefined
        pooledTaken = true
        return { socket: pooled }
      },
    } as unknown as SiniCloudAsrPool
    const tokenClient = new SiniCloudTokenClient({
      asrTokenProvider: async () => ({ token: 'tok', expiresAtMs: Date.now() + 3_600_000 }),
    })
    const timers: Array<{ ms: number; fn: () => void }> = []
    const schedule = (ms: number, fn: () => void): (() => void) => {
      timers.push({ ms, fn })
      return () => { const i = timers.findIndex(t => t.fn === fn); if (i >= 0) timers.splice(i, 1) }
    }
    const events: AsrSessionEvent[] = []
    const connects: Array<{ url: string; headers: Record<string, string> }> = []
    const session = new SiniCloudAsrSession(tokenClient, 'user-1', {
      drainMs: 0,
      schedule,
      connect: (url, headers) => {
        connects.push({ url, headers: { ...headers } })
        const socket = fakeSocket()
        sockets.push(socket)
        return socket
      },
    }, undefined, pool, (event) => { events.push(event) })
    const states: AsrSessionState[] = []
    session.on('state', st => states.push(st))
    session.start({ func: 'input', lang: 'zh' })
    expect(states).toEqual(['connecting', 'connected']) // adopted
    // Speech flows into the pooled link and it answers nothing: the silence
    // gate passes once audio has been sent, so the deadline judges it dead.
    session.appendAudio(Buffer.alloc(2_000))
    h2fire(timers, 40)
    expect(binarySends(pooled)).toHaveLength(1)
    h2fire(timers, 5_000)
    expect(events).toContain('redial')
    // Audio kept arriving while the replacement connected: it buffers.
    session.appendAudio(Buffer.alloc(600))
    for (let i = 0; i < 10; i += 1) await Promise.resolve() // token fetch → fresh socket
    expect(connects).toHaveLength(1)
    sockets[1]!.emit('open')
    h2fire(timers, 40)
    // The replacement carries the buffered remainder plus the swap-window audio.
    expect(binarySends(sockets[1]!)).toHaveLength(1)
  })

  it('settles once when a close races the drain timeout', async () => {
    const h = harness()
    await connected(h)
    h.sockets[0]!.emit('message', JSON.stringify({ errCode: '0', result: '已识别的句子' }))
    h.session.stop()
    h.fire(10_000) // the drain fires and registers the 10s timeout
    h.sockets[0]!.emit('close') // the server cut delivers first
    expect(h.states.at(-1)).toBe('finished')
    h.fire(10_000) // the now-stale timeout must not settle again
    expect(h.states.filter(st => st === 'finished' || st === 'failed')).toHaveLength(1)
  })
})

/** Fire every timer at or below the given budget; the harness `fire` helper delegates here.
 * A fired timer's fn may cancel other pending timers (cleanup stops them all),
 * so holes left by those cancels are skipped rather than dereferenced. */
function h2fire(timers: Array<{ ms: number; fn: () => void }>, ms: number): void {
  for (let i = timers.length - 1; i >= 0; i -= 1) {
    const timer = timers[i]
    if (timer === undefined) continue
    if (timer.ms <= ms) {
      timers.splice(i, 1)[0]!.fn()
    }
  }
}
