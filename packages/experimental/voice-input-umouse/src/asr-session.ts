/**
 * The recognition-session seam the voice agent drives: one instance per
 * key-press session, fed raw PCM, reporting progress and terminal states as
 * strings so no vendor's numeric codes cross this boundary.
 * @module voice-input-umouse/asr-session
 */

/**
 * Session lifecycle states, reported through {@link AsrSessionEvents.state}.
 * `connecting`/`connected` are progress states; the other four are terminal —
 * exactly one arrives per session.
 */
export type AsrSessionState = 'connecting' | 'connected' | 'disconnected' | 'finished' | 'failed' | 'cancelled'

/** Event surface every recognition implementation exposes. */
export interface AsrSessionEvents {
  /**
   * Session progress or terminal state; terminal states fire exactly once.
   * @mode emit
   * @param state - the session state.
   */
  on(event: 'state', listener: (state: AsrSessionState) => void): unknown
  /**
   * Rolling recognition of the utterance in progress; replaces any earlier
   * intermediate of the same sentence.
   * @mode emit
   * @param text - current sentence text so far.
   */
  on(event: 'intermediate', listener: (text: string) => void): unknown
  /**
   * One complete sentence. Sessions may produce several finals; each final is
   * that sentence's full text (never an accumulation over earlier sentences).
   * @mode emit
   * @param text - the finished sentence.
   * @param translation - that sentence's translation, when the session runs
   * with live translation enabled and the provider returned one.
   */
  on(event: 'final', listener: (text: string, translation?: string) => void): unknown
  /**
   * Terminal failure detail.
   * @mode emit
   * @param code - implementation-facing error label.
   * @param message - human-readable failure.
   */
  on(event: 'error', listener: (code: string, message: string) => void): unknown
}

/** One key-press recognition session over 16 kHz/16-bit/mono PCM. */
export interface AsrSession extends AsrSessionEvents {
  /**
   * Open the session. Connection proceeds asynchronously; progress arrives
   * through `state`. Audio accepted before the socket connects is buffered
   * until it does.
   * @param params - recognition language and mode knobs.
   * @returns 0 when the session accepted the start; nonzero for an immediate
   * rejection (already started, credentials unavailable).
   */
  start(params: AsrStartParams): number
  /**
   * Feed PCM. Accepted from `start` until a terminal state; late frames are
   * dropped, not errors.
   * @param pcm - 16 kHz/16-bit/mono little-endian PCM.
   * @param len - byte length of valid audio in `pcm`.
   * @returns 0 while the session accepts audio; nonzero once it does not.
   */
  appendAudio(pcm: Buffer, len?: number): number
  /**
   * Flush remaining audio and wait for the final sentences; `finished` (or a
   * failure state) follows. Idempotent per session.
   * @returns 0 when the stop was accepted; nonzero when not voicing.
   */
  stop(): number
  /**
   * Abort immediately: drop buffered audio, close the connection, and report
   * `cancelled`. Idempotent per session.
   * @returns 0 always.
   */
  cancel(): number
}

/** Recognition parameters for one session. */
export interface AsrStartParams {
  /** Recognition purpose; `translate` enables live translation when supported. */
  func: 'input' | 'translate'
  /** Recognition language code from the provider's language table (`zh`, `en`, …). */
  lang: string
  /** Translation source language code (`zh`, `en`, …); only with func `translate`. */
  translationSource?: string
  /** Translation target language code (`en`, `ja`, …); only with func `translate`. */
  translationTarget?: string
}

/** Creates one recognition session per key press; each session serves exactly one start. */
export type AsrSessionFactory = () => AsrSession
