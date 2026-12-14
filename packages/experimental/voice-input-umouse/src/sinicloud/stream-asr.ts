/**
 * SiniCloud streaming recognition session (`talentStreamAsr`): one WebSocket
 * per key press, PCM sent as paced 1280-byte frames (never one burst, however
 * much audio buffered while the link was down), sentence finals by errCode,
 * and a text `"end"` frame that leaves only after the paced queue — trailing
 * silence included — has drained. A warm-standby pool may hand the session an
 * already connected socket, skipping the handshake wait.
 *
 * Resilience (ported from the reference clients' proven behavior): a link
 * that opens but stays silent — the mac NAT-black-hole / half-dead-server
 * case measured at high frequency on real machines — gets one silent
 * auto-redial with the buffered audio preserved; a server cut, an abrupt
 * transport error, or a drain timeout after any message delivers what was
 * already recognized instead of failing the whole utterance (failing would
 * roll back typed text); provider-transient error codes (5000 series) swap
 * the link once like the zero-response tier; a connected link cut or
 * erroring before any frame arrived (a stale pool standby, a server
 * eviction) swaps the link once the same way; a failed initial handshake
 * (token or socket) retries once with the buffered audio kept. A pooled
 * link owes no echo, so its zero-response deadline waits for speech, not
 * silence. Only a session that never heard from the server reports
 * `failed`; the next key press then starts fresh.
 * @module voice-input-umouse/sinicloud/stream-asr
 */

import { WebSocket } from 'ws'
import { TypedAsrEmitter } from '../typed-asr-emitter.ts'
import type { AsrSession, AsrSessionState, AsrStartParams } from '../asr-session.ts'
import type { SiniCloudAsrPool } from './asr-pool.ts'
import type { SiniCloudTokenClient } from './token.ts'

/** Default public streaming endpoint. */
export const DEFAULT_STREAM_URL = 'ws://openapi.sinicloud.com/talentStreamAsr'

/** ~300 ms of 16 kHz/16-bit mono silence queued after the flushed tail before `"end"`. */
const SILENCE_TAIL = Buffer.alloc(9600)

/** One paced frame: 40 ms of 16 kHz/16-bit mono audio. Both reference clients
 * converged on this granularity (finer than 100 ms chunks keeps the server's
 * streaming VAD smooth) and it stays above the server's 80-byte drop floor. */
const FRAME_BYTES = 1280

/** Pacer tick. Every send happens inside the tick, so the rate cap below holds
 * exactly however bursty the device delivers audio (BLE batches included). */
const PACE_TICK_MS = 40

/** Frames per tick ≈ 3× realtime: the catch-up cap for buffered audio
 * (pre-connection backlog, redial dead windows). Faster catch-up re-creates
 * the burst the server punishes with zero incremental results. */
const PACE_FRAMES_PER_TICK = 3

/** Recognition-language code to SiniCloud `lanid` mapping. Doc language codes
 * come first; `zh_cn`/`en_us` are legacy setting tags kept as aliases so
 * persisted profile patches keep resolving. Unknown codes default to Chinese
 * (the doc's own `lanid` default). */
export const LANG_LANID: Record<string, number> = {
  zh: 0, en: 1, ja: 2, ko: 3, yue: 4, ru: 5, es: 7, it: 8, fr: 10, de: 11, pt: 12,
  zh_cn: 0, en_us: 1,
}

/** Constructor seams for tests. */
export interface StreamAsrInternals {
  /** WebSocket factory; defaults to `new ws(url, { headers })`. */
  connect?: (url: string, headers: Record<string, string>) => WebSocket
  /** Millisecond timers; defaults to `setTimeout`. */
  schedule?: (ms: number, fn: () => void) => () => void
  /** Tail-drain window between key-up and the `"end"` frame; defaults to 1000 ms. */
  drainMs?: number
}

type Phase = 'idle' | 'connecting' | 'connected' | 'draining' | 'ending' | 'terminal'

/** Session-level resilience events, surfaced for diagnostics through {@link SiniCloudAsrSession}. */
export type AsrSessionEvent =
  | 'redial'
  | 'zero-response'
  | 'server-close-deliver'
  | 'drain-deliver'
  | 'transport-error-deliver'
  | 'connect-retry'

/** How long an opened link may stay silent before the zero-response tier arms. */
const NO_RESPONSE_MS = 5_000

/** Handshake deadline: token fetch plus socket open, per connection attempt. */
const CONNECT_DEADLINE_MS = 5_000

/** Backoff before the single initial-handshake retry; the reference client's first step. */
const RECONNECT_DELAY_MS = 250

/** One key-press streaming session. */
export class SiniCloudAsrSession extends TypedAsrEmitter implements AsrSession {
  private phase: Phase = 'idle'
  private socket: WebSocket | undefined
  private pendingAudio: Buffer[] = []
  private pendingBytes = 0
  /** Self-rearming pacer cancel; armed while audio may still owe the server. */
  private paceStop: (() => void) | undefined
  /** The stop()'s drain enqueued its trailing silence; `"end"` may leave once the queue empties. */
  private drainTailQueued = false
  private terminalTimerStop: (() => void) | undefined
  private drainTimerStop: (() => void) | undefined
  private noResponseTimerStop: (() => void) | undefined
  /**
   * Handshake deadline cancel; deliberately separate from
   * {@link terminalTimerStop}: a late open during the drain cancels only its
   * own deadline, never the drain's 10 s delivery deadline.
   */
  private connectTimerStop: (() => void) | undefined
  /** Initial-handshake retries spent; the budget is one (redials are separate). */
  private connectAttempts = 0
  /** Whether any server frame ever arrived on this session (any socket). */
  private receivedAnyMessage = false
  /** Redials spent on the zero-response tier; the budget is one. */
  private redialCount = 0
  /** A replacement connection is being established; its state changes stay unemitted. */
  private redialing = false
  /** Whether any audio frame has left this session — an adopted link owes no echo, so only speech proves it lives. */
  private sentAnyAudio = false
  /** Whether this link still owes the handshake echo: fresh links do; an adopted pool link consumed its echo at warm time. */
  private linkOwesEcho = false
  private readonly internals: StreamAsrInternals
  private readonly schedule: NonNullable<StreamAsrInternals['schedule']>
  private readonly drainMs: number
  private connectQuery = ''

  /**
   * @param tokenClient - platform token source.
   * @param userId - stable per-customer user id (device SN by default).
   * @param internals - WebSocket and timer seams for tests.
   * @param url - endpoint override.
   * @param pool - warm-standby pool; a hit skips the handshake wait.
   * @param onSessionEvent - resilience-event sink for diagnostics; absent is silent.
   */
  constructor(
    private readonly tokenClient: SiniCloudTokenClient,
    private readonly userId: string,
    internals: StreamAsrInternals = {},
    private readonly url: string = DEFAULT_STREAM_URL,
    private readonly pool?: SiniCloudAsrPool,
    private readonly onSessionEvent?: (event: AsrSessionEvent) => void,
  ) {
    super()
    this.internals = internals
    this.drainMs = internals.drainMs ?? 1000
    this.schedule = internals.schedule ?? ((ms, fn) => {
      const timer = setTimeout(fn, ms)
      return () => { clearTimeout(timer) }
    })
  }

  start(params: AsrStartParams): number {
    if (this.phase !== 'idle') return -2
    this.phase = 'connecting'
    this.emitState('connecting')
    const lanid = LANG_LANID[params.lang] ?? 0
    // lid=1 enables the provider's live translation; fromlan is the spoken
    // language's code and tolan the configured target. Speech sessions keep
    // lid=0 (plain recognition). The whole query is also the standby pool's
    // key, so a pooled socket always carries this session's translation mode.
    this.connectQuery = params.func === 'translate'
      ? `lanid=${String(lanid)}&lid=1&fromlan=${encodeURIComponent(params.translationSource ?? 'zh')}&tolan=${encodeURIComponent(params.translationTarget ?? 'en')}`
      : `lanid=${String(lanid)}`
    this.connect()
    return 0
  }

  /** Acquire a connection: the standby pool first, then token + WebSocket. */
  private connect(): void {
    const pooled = this.pool?.acquire(this.connectQuery)
    if (pooled !== undefined) {
      this.adopt(pooled.socket)
      return
    }
    void this.tokenClient.fetchToken().then(
      (token) => { this.open(token) },
      (error: unknown) => {
        if (this.retryConnect()) return
        this.fail('token', `获取访问令牌失败：${String(error)}`)
      },
    )
    this.connectTimerStop = this.schedule(CONNECT_DEADLINE_MS, () => {
      this.connectTimerStop = undefined
      if (this.retryConnect()) return
      this.fail('timeout', '识别连接超时（5 秒未握手）')
    })
  }

  /**
   * One retry of the initial handshake (token fetch or socket open) after a
   * transient failure, keeping the buffered audio: the reference clients
   * retry the same way instead of dropping a held utterance. Redials carry
   * their own budget and never pass here.
   * @returns true when the retry was scheduled; false when the budget is
   *   spent, the session is not handshaking, or a redial owns the connect.
   */
  private retryConnect(): boolean {
    if (this.connectAttempts >= 1 || this.phase !== 'connecting' || this.redialing) return false
    this.connectAttempts += 1
    this.onSessionEvent?.('connect-retry')
    this.connectTimerStop?.()
    this.connectTimerStop = undefined
    const socket = this.socket
    this.socket = undefined
    if (socket !== undefined) {
      socket.removeAllListeners()
      socket.on('error', () => { /* absorb the aborted handshake */ })
      try { socket.close() } catch { /* an aborted socket may already be closed */ }
    }
    this.schedule(RECONNECT_DELAY_MS, () => {
      if (this.phase === 'terminal') return
      this.connect()
    })
    return true
  }

  appendAudio(pcm: Buffer, len?: number): number {
    if (this.phase === 'idle' || this.phase === 'terminal') return -4
    const bytes = pcm.subarray(0, len ?? pcm.length)
    if (bytes.length === 0) return 0
    this.pendingAudio.push(bytes)
    this.pendingBytes += bytes.length
    return 0
  }

  stop(): number {
    if (this.phase === 'idle' || this.phase === 'terminal' || this.phase === 'ending') return -4
    // Tail-drain window: the device pipeline still carries 100-300 ms of
    // audio at key-up (vendor guidance: stop recognition 1-1.5 s after the
    // last audio). Keep appending until the window closes, then end.
    this.phase = 'ending'
    this.drainTimerStop = this.schedule(this.drainMs, () => {
      this.drainTimerStop = undefined
      if (this.phase !== 'ending') return
      // A link still handshaking keeps waiting: its own connect deadline (or
      // the retry after it) and the 10 s delivery deadline below bound the
      // wait, and a late open lets the pacer deliver the buffered utterance
      // instead of failing it.
      // Trailing silence: the server's VAD closes the sentence only on a
      // silent tail, and a key-up straight after speech sends none — the
      // in-progress sentence then never yields its final frame. It joins the
      // paced queue (never a one-frame burst) and `"end"` leaves only after
      // the whole queue has drained (see pumpFrames).
      this.pendingAudio.push(SILENCE_TAIL)
      this.pendingBytes += SILENCE_TAIL.length
      this.drainTailQueued = true
      this.ensurePacer()
      this.armTimer(10_000, () => {
        // A drain that already carried frames delivers what it recognized —
        // failing here would roll back typed text through the error path.
        // A session that never heard from the server still fails loud.
        if (this.receivedAnyMessage) {
          this.onSessionEvent?.('drain-deliver')
          this.cleanup()
          this.settle('finished')
          return
        }
        this.fail('timeout', '识别收尾超时（10 秒未收到结束帧）')
      })
    })
    return 0
  }

  cancel(): number {
    if (this.phase === 'terminal') return 0
    this.cleanup()
    this.settle('cancelled')
    return 0
  }

  private open(token: { token: string }): void {
    if (this.phase === 'terminal') return
    const url = `${this.url}?${this.connectQuery}`
    const headers = { 'X-SC-Authorization': token.token, 'X-SC-User-Id': this.userId }
    const socket = this.internals.connect?.(url, headers) ?? new WebSocket(url, { headers })
    this.socket = socket
    socket.on('open', () => {
      // Cancel the handshake deadline before the phase guard: a late open
      // while the session already drains must cancel only its own deadline —
      // the drain's 10 s delivery deadline lives in a separate slot.
      this.connectTimerStop?.()
      this.connectTimerStop = undefined
      if (this.phase !== 'connecting') return
      this.phase = 'connected'
      this.terminalTimerStop?.()
      // A redial's replacement stays unemitted: the agent already sits in
      // listening state and a re-emitted 'connecting' would re-place the
      // bubble window mid-utterance.
      if (!this.redialing) this.emitState('connected')
      this.redialing = false
      this.linkOwesEcho = true
      this.armNoResponse()
      this.ensurePacer()
    })
    socket.on('message', (data: unknown) => { this.onMessage(data) })
    socket.on('close', () => { this.onClose() })
    socket.on('error', (error: Error) => { this.onSocketError(error) })
  }

  /** Take over an already-handshaken pooled socket: connected at once. */
  private adopt(socket: WebSocket): void {
    if (this.phase === 'terminal') {
      try { socket.close() } catch { /* already closed */ }
      return
    }
    this.socket = socket
    this.phase = 'connected'
    if (!this.redialing) this.emitState('connected' satisfies AsrSessionState)
    this.redialing = false
    socket.on('message', (data: unknown) => { this.onMessage(data) })
    socket.on('close', () => { this.onClose() })
    socket.on('error', (error: Error) => { this.onSocketError(error) })
    this.armNoResponse()
    this.ensurePacer()
  }

  /**
   * An abrupt transport death (ws emits error before close) follows the same
   * deliver-what-was-recognized rule as a server cut: failing here would roll
   * back typed text through sessionAbort. A replacement handshake dying, a
   * handshaking link that can still retry, and a link that never delivered
   * keep their loud-failure paths.
   * @param error - the transport error.
   */
  private onSocketError(error: Error): void {
    if (this.phase === 'terminal') return
    if (this.phase === 'draining') {
      this.cleanup()
      this.settle('finished')
      return
    }
    if (this.redialing) {
      this.cleanup()
      this.fail('network', '识别重拨连接未建立')
      return
    }
    if (this.receivedAnyMessage) {
      this.onSessionEvent?.('transport-error-deliver')
      this.cleanup()
      this.settle('finished')
      return
    }
    if (this.redialUnprovenLink()) return
    if (this.retryConnect()) return
    this.fail('network', `识别连接错误：${String(error)}`)
  }

  private onMessage(data: unknown): void {
    if (this.phase === 'terminal') return
    // Any server frame proves the link lives: the handshake echo arrives
    // immediately on a healthy link, so this also cancels the zero-response
    // deadline armed at open.
    this.receivedAnyMessage = true
    this.noResponseTimerStop?.()
    this.noResponseTimerStop = undefined
    let text: string
    if (typeof data === 'string') text = data
    else if (Buffer.isBuffer(data) || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      text = Buffer.from(data as Uint8Array).toString('utf8')
    } else return
    let frame: { errCode?: unknown; result?: unknown; trans?: unknown }
    try {
      frame = JSON.parse(text) as typeof frame
    } catch {
      this.emitError('protocol', `无法解析服务端消息：${text.slice(0, 120)}`)
      return
    }
    const translation = typeof frame.trans === 'string' && frame.trans !== '' ? frame.trans : undefined
    const code = typeof frame.errCode === 'string' ? frame.errCode : String(frame.errCode)
    const result = typeof frame.result === 'string' ? frame.result : ''
    // The vendor contract classifies by errCode alone — the End field also
    // arrives on rolling frames and must not drive sentence boundaries.
    if (code === '3') {
      // Rolling intermediate: the current sentence's latest full text.
      if (result !== '') this.emitIntermediate(result)
      return
    }
    if (code === '0') {
      // One finished sentence per frame; sessions may deliver several. Live
      // translation rides the same frame in `trans`.
      if (result !== '') this.emitFinal(result, translation)
      return
    }
    if (code === '1000' || code === '1001') return // handshake echo; low balance stays connected
    if (code === '4010') {
      // Token revoked server-side: drop the cached token so the next session
      // re-requests, then fail this one loud.
      this.tokenClient.invalidate()
      this.fail('token-revoked', '识别服务错误 4010：token 已失效（缓存已刷新，下次按键重试）')
      return
    }
    if (code === '-1') {
      // Audio too short to recognize: an empty-ended session, not a failure.
      this.cleanup()
      this.settle('finished')
      return
    }
    if (code === '5000' || code === '5001' || code === '5002') {
      // Provider-transient server errors (classification from the reference
      // client): swap the link once like the zero-response tier instead of
      // failing the utterance; only a listening session can redial — a
      // draining one has already queued its tail and fails with the code.
      if (this.phase === 'connected' && this.redialCount < 1) {
        this.redialCount += 1
        this.onSessionEvent?.('redial')
        this.redial()
        return
      }
      this.fail(`server-${code}`, `识别服务瞬时错误 ${code}：${result}`)
      return
    }
    if (code === '10') {
      // Stream end acknowledged. A key-up that cut a sentence mid-word leaves
      // no separate final frame: the ack itself carries the last sentence's
      // result and translation, so they must be delivered before finishing.
      // The last sentence's final frame may still be in flight behind this
      // one — keep listening until the server closes or a short cap elapses,
      // then finish with every final delivered.
      if (result !== '') this.emitFinal(result, translation)
      this.phase = 'draining'
      this.terminalTimerStop?.()
      this.terminalTimerStop = this.schedule(500, () => {
        this.cleanup()
        this.settle('finished')
      })
      return
    }
    this.fail(`server-${code}`, `识别服务错误 ${code}：${result}`)
  }

  private onClose(): void {
    if (this.phase === 'terminal') return
    if (this.phase === 'draining') {
      this.cleanup()
      this.settle('finished')
      return
    }
    // A replacement connection dying mid-handshake: the redial tier failed.
    if (this.redialing) {
      this.cleanup()
      this.fail('network', '识别重拨连接未建立')
      return
    }
    // The server cutting a link that had already delivered frames carries
    // real recognized text: finish with what arrived instead of failing the
    // whole utterance (the reference client's deliver-on-close behavior).
    if (this.receivedAnyMessage) {
      this.onSessionEvent?.('server-close-deliver')
      this.cleanup()
      this.settle('finished')
      return
    }
    if (this.redialUnprovenLink()) return
    // A close before the handshake finished gets the same single retry as an
    // erroring one; a spent budget keeps the loud failure.
    if (this.retryConnect()) return
    // The server should close only after errCode=10; anything else is a break.
    this.cleanup()
    this.fail('network', '识别连接在结束前断开')
  }

  /**
   * A connected link cut or erroring before any frame arrived never proved
   * itself (a stale pool standby the server evicted, a rejected fresh
   * link): swap it once like the zero-response tier instead of failing the
   * buffered utterance. A spent budget keeps the loud failure.
   * @returns true when the swap was armed.
   */
  private redialUnprovenLink(): boolean {
    if (this.phase !== 'connected' || this.receivedAnyMessage || this.redialing || this.redialCount >= 1) return false
    this.redialCount += 1
    this.onSessionEvent?.('redial')
    this.redial()
    return true
  }

  /**
   * The zero-response tier: an opened link with no server frame in
   * {@link NO_RESPONSE_MS} is dead (NAT black hole, half-dead server). One
   * silent redial keeps the buffered audio and re-runs the connection; a
   * second silent window fails the session. An adopted pool link owes no
   * echo — nothing should have answered before audio was sent — so its
   * deadline keeps waiting through a silent hold instead of spending the
   * redial budget.
   */
  private armNoResponse(): void {
    this.noResponseTimerStop?.()
    this.noResponseTimerStop = this.schedule(NO_RESPONSE_MS, () => {
      this.noResponseTimerStop = undefined
      if (this.phase !== 'connected') return
      if (!this.linkOwesEcho && !this.sentAnyAudio) {
        this.armNoResponse()
        return
      }
      if (this.redialCount >= 1) {
        this.onSessionEvent?.('zero-response')
        this.fail('timeout', '识别服务无响应（自动重拨后仍无响应）')
        return
      }
      this.redialCount += 1
      this.onSessionEvent?.('redial')
      this.redial()
    })
  }

  /** Swap the dead link for a fresh one, keeping the buffered audio. */
  private redial(): void {
    this.redialing = true
    this.phase = 'connecting'
    // Detach and close the dead socket without clearing the audio buffer:
    // everything appended during the dead window replays on the replacement.
    this.terminalTimerStop?.()
    this.terminalTimerStop = undefined
    this.connectTimerStop?.()
    this.connectTimerStop = undefined
    // The zero-response deadline belongs to the dying link; the replacement
    // arms its own at open or adopt.
    this.noResponseTimerStop?.()
    this.noResponseTimerStop = undefined
    const socket = this.socket
    this.socket = undefined
    if (socket !== undefined) {
      socket.removeAllListeners()
      socket.on('error', () => { /* absorb the aborted handshake */ })
      try { socket.close() } catch { /* an aborted socket may already be closed */ }
    }
    this.connect()
  }

  private fail(code: string, message: string): void {
    if (this.phase === 'terminal') return
    this.cleanup()
    this.emitError(code, message)
    this.settle('failed')
  }

  private settle(state: Extract<AsrSessionState, 'finished' | 'failed' | 'cancelled'>): void {
    // Timer, socket, and server events can race into the terminal phase from
    // several directions at once; a second settlement would double-deliver
    // the terminal state (a second sessionEnd or a second AI intent).
    if (this.phase === 'terminal') return
    this.phase = 'terminal'
    this.emitState(state)
  }

  /** Arm the paced sender once; ticks no-op while no open socket exists. */
  private ensurePacer(): void {
    if (this.paceStop !== undefined) return
    const tick = (): void => {
      this.paceStop = this.schedule(PACE_TICK_MS, tick)
      this.pumpFrames()
    }
    this.paceStop = this.schedule(PACE_TICK_MS, tick)
  }

  /** Take ≤ `size` bytes off the front of the audio queue, splicing across queued frames. */
  private takeFrame(size: number): Buffer {
    const parts: Buffer[] = []
    let need = size
    while (need > 0 && this.pendingAudio.length > 0) {
      const head = this.pendingAudio[0]
      if (head === undefined) break
      if (head.length <= need) {
        parts.push(head)
        need -= head.length
        this.pendingAudio.shift()
      } else {
        parts.push(head.subarray(0, need))
        this.pendingAudio[0] = head.subarray(need)
        need = 0
      }
    }
    this.pendingBytes -= size - need
    return parts.length === 1 && parts[0] !== undefined ? parts[0] : Buffer.concat(parts)
  }

  /**
   * The paced sender: at most {@link PACE_FRAMES_PER_TICK} full frames per
   * tick (≤3× realtime), so any buffered backlog — pre-connection audio, a
   * redial dead window, the stop()'s enqueued silence — reaches the server as
   * a uniform stream instead of one burst (the server answers bursts with
   * zero incremental results). Realtime keeps sub-frame dust queued until
   * more audio completes a frame; the drain flushes it, then sends `"end"`
   * only once the whole queue has left. A throwing send drops the rest of the
   * tick without killing the host — the close handlers and the drain deadline
   * own a dying link.
   */
  private pumpFrames(): void {
    if (this.phase === 'idle' || this.phase === 'terminal') return
    const socket = this.socket
    if (socket === undefined || socket.readyState !== WebSocket.OPEN) return
    if (this.phase !== 'connected' && this.phase !== 'ending') return
    let sent = 0
    while (sent < PACE_FRAMES_PER_TICK && this.pendingBytes >= FRAME_BYTES) {
      try {
        socket.send(this.takeFrame(FRAME_BYTES))
        this.sentAnyAudio = true
      } catch {
        return
      }
      sent += 1
    }
    // Drain tail dust: below one frame and stop()'s tail already queued —
    // flush it so `"end"` is not held hostage by a partial remainder.
    if (this.drainTailQueued && this.pendingBytes > 0 && this.pendingBytes < FRAME_BYTES) {
      try {
        socket.send(this.takeFrame(this.pendingBytes))
        this.sentAnyAudio = true
      } catch {
        return
      }
    }
    if (this.drainTailQueued && this.pendingBytes === 0) {
      this.drainTailQueued = false
      try {
        socket.send('end')
      } catch {
        /* a link that cannot take "end" dies through its close handlers */
      }
    }
  }

  private armTimer(ms: number, onFire: () => void): void {
    this.terminalTimerStop?.()
    this.terminalTimerStop = this.schedule(ms, onFire)
  }

  private cleanup(): void {
    this.drainTimerStop?.()
    this.drainTimerStop = undefined
    this.terminalTimerStop?.()
    this.terminalTimerStop = undefined
    this.connectTimerStop?.()
    this.connectTimerStop = undefined
    this.paceStop?.()
    this.paceStop = undefined
    this.noResponseTimerStop?.()
    this.noResponseTimerStop = undefined
    this.drainTailQueued = false
    this.pendingAudio = []
    this.pendingBytes = 0
    const socket = this.socket
    this.socket = undefined
    if (socket === undefined) return
    socket.removeAllListeners()
    // ws aborts a CONNECTING handshake by emitting 'error' one tick after
    // close(); with every listener detached that emission would surface as an
    // unhandled 'error' and kill the host, so a sink stays attached until the
    // socket dies — the same contract as the pool's closeQuietly.
    socket.on('error', () => { /* absorb the aborted handshake */ })
    try { socket.close() } catch { /* an aborted socket may already be closed */ }
  }
}
