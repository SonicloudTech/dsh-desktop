/**
 * SiniCloud warm-standby connection pool: keeps one pre-handshaken WebSocket
 * ready so a key press starts streaming immediately, and quietly rebuilds a
 * fresh standby after each hand-off. A standby that breaks, idles out, or
 * misses a language change is dropped silently — a key press then falls back
 * to building its own connection, so the pool can never block or fail a
 * session.
 * @module voice-input-umouse/sinicloud/asr-pool
 */

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { WebSocket } from 'ws'
import type { SiniCloudTokenClient } from './token.ts'

/** A pooled connection's live state. */
interface Standby {
  readonly socket: WebSocket
  /** Full endpoint query this socket was opened with (lanid plus translation mode). */
  readonly query: string
  ready: boolean
}

/** Connection and timer seams for tests. */
export interface AsrPoolInternals {
  /** Connection factory mirroring the session's seam, with auth headers. */
  connect?: (url: string, headers: Record<string, string>) => WebSocket
  /** Millisecond timers; defaults to `setTimeout`. */
  schedule?: (ms: number, fn: () => void) => () => void
}

/** A handed-off, already-connected socket for one session's exclusive use. */
export interface AcquiredConnection {
  readonly socket: WebSocket
}

/** How long an unused standby stays open before the pool closes it. */
const STANDBY_IDLE_MS = 30_000

/** Capacity-one warm-standby pool over the SiniCloud streaming endpoint. */
export class SiniCloudAsrPool {
  private standby: Standby | undefined
  private idleStop: (() => void) | undefined
  private disposed = false
  private readonly schedule: NonNullable<AsrPoolInternals['schedule']>

  /**
   * @param tokenClient - platform token source.
   * @param userId - stable per-customer user id.
   * @param url - streaming endpoint.
   * @param internals - clock, timer, and connection seams for tests.
   */
  constructor(
    private readonly tokenClient: SiniCloudTokenClient,
    private readonly userId: string,
    private readonly url: string,
    internals: AsrPoolInternals = {},
  ) {
    this.schedule = internals.schedule ?? ((ms, fn) => {
      const timer = setTimeout(fn, ms)
      return () => { clearTimeout(timer) }
    })
    this.connect = internals.connect ?? ((url2, headers) => {
      const require = createRequire(fileURLToPath(import.meta.url))
      const { WebSocket: Ws } = require('ws') as typeof import('ws')
      return new Ws(url2, { headers })
    })
  }

  private readonly connect: (url: string, headers: Record<string, string>) => WebSocket

  /**
   * Hand the standby to a starting session, if one is ready for the exact
   * connection query. Translation mode lives in the query, so a translate
   * session never adopts a plain-recognition standby. Never waits and never
   * fails: a miss simply means the session builds its own connection. After
   * a hit — or any miss, including the empty pool an idle timeout leaves
   * behind — the pool rebuilds a standby for the wanted query, so only the
   * first press after an idle gap pays its own handshake.
   * @param query - full endpoint query the session will open with.
   * @returns the pre-connected socket, or undefined when nothing fits.
   */
  acquire(query: string): AcquiredConnection | undefined {
    const standby = this.standby
    this.standby = undefined
    this.idleStop?.()
    this.idleStop = undefined
    if (standby === undefined || !standby.ready || standby.query !== query) {
      if (standby !== undefined) closeQuietly(standby.socket)
      this.warm(query)
      return undefined
    }
    standby.socket.removeAllListeners()
    this.warm(query)
    return { socket: standby.socket }
  }

  /**
   * Start building one standby for the given connection query. A standby
   * already building or ready for that query is left alone; a standby for
   * another query is closed first. Failures are silent — the next acquire
   * falls back to session-owned connection setup.
   * @param query - full endpoint query to prepare for.
   */
  warm(query: string): void {
    if (this.disposed) return
    if (this.standby !== undefined) {
      if (this.standby.query === query) return
      this.dropStandby()
    }
    this.tokenClient.fetchToken().then(
      (token) => { this.openStandby(token.token, query) },
      () => { /* token miss stays silent; the next warm retries */ },
    )
  }

  /** Close any standby; the plugin's lifetime owns this. */
  dispose(): void {
    this.disposed = true
    this.dropStandby()
  }

  private openStandby(token: string, query: string): void {
    if (this.disposed || this.standby !== undefined) return
    const url = `${this.url}?${query}`
    const headers = { 'X-SC-Authorization': token, 'X-SC-User-Id': this.userId }
    let socket: WebSocket
    try {
      socket = this.connect(url, headers)
    } catch {
      return // build failures are silent; the next warm retries
    }
    const standby: Standby = { socket, query, ready: false }
    this.standby = standby
    socket.on('open', () => {
      if (this.disposed || this.standby !== standby) closeQuietly(socket)
    })
    socket.on('message', (data: unknown) => {
      if (this.disposed || this.standby !== standby) return
      const text = typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8')
      let frame: { errCode?: unknown }
      try {
        frame = JSON.parse(text) as typeof frame
      } catch {
        this.dropStandby()
        return
      }
      const code = typeof frame.errCode === 'string' ? frame.errCode : String(frame.errCode)
      if (code === '1000') {
        standby.ready = true
        this.armIdle()
        return
      }
      if (code === '4010') this.tokenClient.invalidate()
      // Anything else on an idle standby is unusable; drop it quietly.
      this.dropStandby()
    })
    socket.on('close', () => { if (this.standby === standby) this.dropStandby() })
    socket.on('error', () => { if (this.standby === standby) this.dropStandby() })
  }

  private armIdle(): void {
    this.idleStop?.()
    this.idleStop = this.schedule(STANDBY_IDLE_MS, () => {
      this.idleStop = undefined
      this.dropStandby()
    })
  }

  private dropStandby(): void {
    this.idleStop?.()
    this.idleStop = undefined
    const standby = this.standby
    this.standby = undefined
    if (standby !== undefined) closeQuietly(standby.socket)
  }
}

/** Detach listeners and close without throwing on an already-dead socket. */
function closeQuietly(socket: WebSocket): void {
  socket.removeAllListeners()
  // ws aborts a CONNECTING handshake by emitting 'error' one tick after
  // close(); with every listener detached that emission would surface as an
  // unhandled 'error' and kill the host process, so a sink stays attached
  // until the socket dies.
  socket.on('error', swallowLateHandshakeError)
  try { socket.close() } catch { /* already closed */ }
}

/** Absorb the late 'error' ws emits after an aborted CONNECTING close. */
function swallowLateHandshakeError(): void { /* nothing to do */ }
