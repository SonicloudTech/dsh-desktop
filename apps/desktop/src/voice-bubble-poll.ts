/**
 * Voice-bubble polling loop: pulls the live voice-session frame from the
 * welcome backend and drives the overlay window. Cadence is 100 ms while a
 * session connects or listens and 50 ms otherwise — the idle cadence is the
 * press-to-bubble latency (the first press always lands on it), so it stays
 * the faster one; identical frames — the host repeats a settled phase until
 * the next session starts — forward once, keeping the page and the Web RPC
 * quiet between sessions. The same read carries the AI-key wake counter: a
 * counter higher than the last observed one wakes the application window when
 * its press timestamp is fresh; a lower one marks a Host restart and only
 * re-baselines. The host publishes a `seq: 0` baseline at startup, so the
 * first real press wakes immediately. The M-key link counter rides the same
 * read with the same dedupe and freshness contract: a fresh press opens the
 * stored URL. The word-conversion and notice counters ride it too: word
 * phases dedupe on `seq` without a freshness window (a conversion runs
 * minutes), notices additionally require the same freshness window as the
 * wake counters so a desktop relaunch never replays an old notice.
 * @module desktop/voice-bubble-poll
 */

import type { DesktopWelcomeBackend } from './welcome-backend.ts'
import type { VoiceBubbleWindow } from './voice-bubble-window.ts'

/** Poll spacing while a session is connecting or listening. */
const ACTIVE_INTERVAL_MS = 100
/** Poll spacing while no session is running; bounds press-to-bubble latency. */
const IDLE_INTERVAL_MS = 50
/** A wake older than this reads as stale — e.g. a pre-restart frame first seen after a desktop relaunch. */
const WAKE_FRESH_MS = 30_000

/** The loop's stop handle. */
export interface VoiceBubblePoll {
  /** Stop polling; the overlay window's lifetime is owned elsewhere. */
  stop(): void
}

/**
 * Start polling the voice-session projection into the overlay.
 * @param backend - live welcome-backend reference; `undefined` reads as
 * nothing to show and keeps the idle cadence.
 * @param acquire - lazily creates-or-returns the overlay window once a real
 * frame first arrives, so an idle run opens nothing.
 * @param onWake - invoked once per new AI-key press the counter reports.
 * @param onTypingPermissionDenied - invoked once per press whose session could
 * not type because macOS denies the app the Accessibility trust.
 * @param onProbeState - invoked once per probe that carries 划词 state or a
 * fresh voice-session start; the text-selection feature gates and popup
 * yielding ride this observer instead of their own poll.
 * @param onLink - invoked once per new M-key link press with the validated URL.
 * @param onWord - invoked once per new word-conversion phase; `phase` names the
 * transition, `path`/`filename`/`saveDir` the finished document, `code` the
 * vendor failure.
 * @param onNotice - invoked once per fresh host notice the counter reports.
 * @param log - reports the first failed delivery in a run of failures without frame content.
 * @returns the loop's stop handle.
 */
export function startVoiceBubblePoll(
  backend: () => DesktopWelcomeBackend | undefined,
  acquire: () => VoiceBubbleWindow,
  onWake: () => void,
  onTypingPermissionDenied: () => void = () => {},
  onProbeState: (state: { textSelection?: { supported: boolean; enabled: boolean; signedIn: boolean; autoTranslate: boolean; mode: 'auto' | 'pinned'; pinnedFrom: string; translationTo: string }; voiceSessionStart: boolean }) => void = () => {},
  onLink: (url: string) => void = () => {},
  onWord: (progress: { phase: 'converting' | 'done' | 'failed'; path?: string; filename?: string; saveDir?: string; code?: string }) => void = () => {},
  onNotice: (kind: 'signin-required' | 'helper-failed' | 'screen-permission-required') => void = () => {},
  log?: (line: string) => void,
): VoiceBubblePoll {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let lastSent: string | undefined
  let deliveryFailed = false
  let lastWakeSeq = -1
  /** M-key link counter last consumed; regression re-baselines after a Host restart. */
  let lastLinkSeq = -1
  /** Word-conversion counter last consumed; regression re-baselines the same way. */
  let lastWordSeq = -1
  /** Host-notice counter last consumed; regression re-baselines the same way. */
  let lastNoticeSeq = -1
  /** Press counter of the last permission denial shown; a higher one is a new press. */
  let lastPermissionSeq = -1
  /** Whether a voice session was live on the previous probe; a rising edge reports a session start. */
  let voiceSessionWasLive = false
  const arm = (ms: number): void => {
    if (stopped) return
    timer = setTimeout(() => { void loop() }, ms)
  }
  const loop = async (): Promise<void> => {
    const current = backend()
    if (current === undefined) {
      arm(IDLE_INTERVAL_MS)
      return
    }
    let interval = IDLE_INTERVAL_MS
    try {
      const probe = await current.voiceMouseProbe()
      if (stopped) return
      if (probe !== undefined) {
        const bubble = probe.bubble
        if (bubble !== undefined) {
          interval = bubble.phase === 'connecting' || bubble.phase === 'listening'
            ? ACTIVE_INTERVAL_MS
            : IDLE_INTERVAL_MS
          const key = JSON.stringify(bubble)
          if (key !== lastSent) {
            try {
              acquire().update(bubble)
              lastSent = key
              deliveryFailed = false
            } catch (error) {
              // Retry the current frame on the next probe. Other key events still need this probe.
              if (!deliveryFailed) {
                const kind = error instanceof Error ? error.constructor.name : typeof error
                log?.(`frame delivery failed (${kind}), retrying on the next poll`)
              }
              deliveryFailed = true
            }
          }
        }
        const voiceSessionLive = bubble !== undefined && (bubble.phase === 'connecting' || bubble.phase === 'listening')
        if (voiceSessionLive && !voiceSessionWasLive || probe.textSelection !== undefined) {
          onProbeState({
            ...probe.textSelection === undefined ? {} : { textSelection: probe.textSelection },
            voiceSessionStart: voiceSessionLive && !voiceSessionWasLive,
          })
        }
        voiceSessionWasLive = voiceSessionLive
        const wake = probe.aiWake
        if (wake !== undefined && typeof wake.seq === 'number') {
          if (wake.seq < lastWakeSeq) {
            lastWakeSeq = wake.seq
          } else if (wake.seq > lastWakeSeq) {
            lastWakeSeq = wake.seq
            if (typeof wake.at === 'number' && Date.now() - wake.at <= WAKE_FRESH_MS) onWake()
          }
        }
        const link = probe.linkWake
        if (link !== undefined && typeof link.seq === 'number') {
          if (link.seq < lastLinkSeq) {
            lastLinkSeq = link.seq
          } else if (link.seq > lastLinkSeq) {
            lastLinkSeq = link.seq
            if (typeof link.at === 'number' && Date.now() - link.at <= WAKE_FRESH_MS) onLink(link.url)
          }
        }
        const word = probe.wordProgress
        if (word !== undefined && typeof word.seq === 'number') {
          if (word.seq < lastWordSeq) {
            lastWordSeq = word.seq
          } else if (word.seq > lastWordSeq) {
            lastWordSeq = word.seq
            onWord({
              phase: word.phase,
              ...word.path === undefined ? {} : { path: word.path },
              ...word.filename === undefined ? {} : { filename: word.filename },
              ...word.saveDir === undefined ? {} : { saveDir: word.saveDir },
              ...word.code === undefined ? {} : { code: word.code },
            })
          }
        }
        const notice = probe.notice
        if (notice !== undefined && typeof notice.seq === 'number') {
          if (notice.seq < lastNoticeSeq) {
            lastNoticeSeq = notice.seq
          } else if (notice.seq > lastNoticeSeq) {
            lastNoticeSeq = notice.seq
            if (typeof notice.at === 'number' && Date.now() - notice.at <= WAKE_FRESH_MS) onNotice(notice.kind)
          }
        }
        // The denial rides the same frame variable as the bubble render: one
        // callback per press, deduped on the same per-press counter. A lower
        // counter reads as a Host restart (mirroring the wake handling above):
        // re-baseline silently so the new run's first denial still reports.
        if (bubble !== undefined && bubble.permissionDenied) {
          if (bubble.seq < lastPermissionSeq) lastPermissionSeq = bubble.seq - 1
          if (bubble.seq > lastPermissionSeq) {
            lastPermissionSeq = bubble.seq
            onTypingPermissionDenied()
          }
        }
      }
    } catch {
      // One failed poll reads as nothing to show; the next tick retries.
    }
    arm(interval)
  }
  void loop()
  return {
    stop() {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
  }
}
