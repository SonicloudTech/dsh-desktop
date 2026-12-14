/**
 * Live voice-session tracker: folds the agent's key/state/text callbacks into
 * the {@link VoiceMouseVoice} projection the desktop bubble overlay renders.
 * Phase transitions notify immediately; interim-text frames notify at most
 * once per {@link VOICE_FRAME_MS} with one trailing flush, so watch-stream
 * consumers are never woken per ASR frame.
 * @module voice-input-umouse/voice-live
 */

import type { AsrSessionState } from './asr-session.ts'

/** Where the desktop bubble overlay parks itself; user-editable. */
export type VoiceBubblePosition = 'bottom-right' | 'bottom-center'

/** Live voice-session phase as the bubble renders it. */
export type VoiceMouseVoicePhase = 'idle' | 'connecting' | 'listening' | 'finished' | 'error'

/** Live voice-session projection consumed by the desktop bubble overlay. */
export interface VoiceMouseVoice {
  /** Session phase; `idle` before the first session of a run. */
  phase: VoiceMouseVoicePhase
  /**
   * Per-press monotone counter. A press whose session fails within one poll
   * gap (~3 ms against a 100 ms poll) never exposes its `connecting` phase,
   * so the settled frame it lands on is byte-identical to the previous
   * press's; the counter keeps every press's frame distinct so downstream
   * dedup re-delivers each one.
   */
  seq: number
  /** Which key function the session runs. */
  mode: 'typing' | 'translation' | 'chat'
  /** Latest interim recognition hypothesis; empty until the first interim frame. */
  interim: string
  /** Accumulated finals — typing: recognized text; translation: translated text; chat: recognized text for the AI-key intent. */
  finalText: string
  /** Accumulated source finals; empty in typing mode. */
  sourceText: string
  /** Bubble parking spot; read live so settings edits apply without a restart. */
  position: VoiceBubblePosition
  /**
   * The running session could not open the typing channel because macOS denies
   * the app the Accessibility trust. Set for the whole press, so the bubble and
   * any permission dialog read one stable fact instead of racing ASR frames.
   */
  permissionDenied: boolean
}

/** Minimum spacing between two interim-frame notifications. */
const VOICE_FRAME_MS = 200

/** Terminal ASR states folded onto the finished/error bubble phases. */
const TERMINAL_PHASE: Record<string, VoiceMouseVoicePhase> = {
  finished: 'finished',
  disconnected: 'finished',
  cancelled: 'finished',
  failed: 'error',
}

/** Timer seam so tests drive the interim throttle deterministically. */
export interface VoiceLiveInternals {
  /** Millisecond clock; defaults to `Date.now`. */
  now?: () => number
  /** One-shot timer; defaults to `setTimeout`. */
  schedule?: (ms: number, fn: () => void) => () => void
}

/** The tracker's callback surface; each call never throws. */
export interface VoiceLiveTracker {
  /** Mutable projection the service snapshot copies; read only. */
  readonly voice: VoiceMouseVoice
  /** Key-press lifecycle: `'speech'`/`'translation'` begins a session, `null` ends one. */
  onKey(active: string | null): void
  /** ASR connection state transitions. */
  onState(state: AsrSessionState): void
  /** Recognition text frames; `translation` rides translation-mode finals. */
  onText(kind: 'intermediate' | 'final', text: string, translation?: string): void
  /** ASR error reports; folds onto the error phase. */
  onError(): void
  /** The typing channel was refused for lack of Accessibility trust; the bubble shows the cause. */
  onTypingPermissionDenied(): void
  /** Release the pending trailing notification, if any. */
  dispose(): void
}

/**
 * Fold agent callbacks into one live voice projection.
 * @param notify - snapshot-invalidations; called immediately for phase and
 * final-text changes, throttled for interim frames.
 * @param internals - clock and timer seams for tests.
 * @returns the tracker whose `voice` the service snapshot projects; the
 * snapshot's position field is the service's live preference read, not this
 * tracker's concern.
 */
export function createVoiceLiveTracker(
  notify: () => void,
  internals: VoiceLiveInternals = {},
): VoiceLiveTracker {
  const now = internals.now ?? (() => Date.now())
  const schedule = internals.schedule ?? ((ms: number, fn: () => void) => {
    const timer = setTimeout(fn, ms)
    return () => { clearTimeout(timer) }
  })
  const voice: VoiceMouseVoice = {
    phase: 'idle',
    seq: 0,
    mode: 'typing',
    interim: '',
    finalText: '',
    sourceText: '',
    position: 'bottom-right',
    permissionDenied: false,
  }
  let throttleUntil = 0
  let cancelTrailing: (() => void) | undefined

  const setPhase = (phase: VoiceMouseVoicePhase): void => {
    if (voice.phase === phase) return
    voice.phase = phase
    notify()
  }

  const notifyInterim = (): void => {
    const at = now()
    if (at >= throttleUntil) {
      throttleUntil = at + VOICE_FRAME_MS
      notify()
      return
    }
    if (cancelTrailing === undefined) {
      cancelTrailing = schedule(throttleUntil - at, () => {
        cancelTrailing = undefined
        throttleUntil = now() + VOICE_FRAME_MS
        notify()
      })
    }
  }

  return {
    voice,
    onKey(active) {
      if (active !== 'speech' && active !== 'translation' && active !== 'ai') return
      voice.mode = active === 'translation' ? 'translation' : active === 'ai' ? 'chat' : 'typing'
      voice.interim = ''
      voice.finalText = ''
      voice.sourceText = ''
      voice.permissionDenied = false
      voice.seq += 1
      voice.phase = 'connecting'
      notify()
    },
    onState(state) {
      const phase = TERMINAL_PHASE[state]
      if (phase !== undefined) setPhase(phase)
      else if (state === 'connected') setPhase('listening')
      else if (state === 'connecting') setPhase('connecting')
    },
    onText(kind, text, translation) {
      if (kind === 'intermediate') {
        voice.interim = text
        notifyInterim()
        return
      }
      if (voice.mode === 'translation') {
        voice.sourceText += text
        if (translation !== undefined) voice.finalText += translation
      } else {
        voice.finalText += text
      }
      voice.interim = ''
      notify()
    },
    onError() {
      setPhase('error')
    },
    onTypingPermissionDenied() {
      if (voice.permissionDenied) return
      voice.permissionDenied = true
      notify()
    },
    dispose() {
      cancelTrailing?.()
      cancelTrailing = undefined
    },
  }
}
