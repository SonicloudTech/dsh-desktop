/**
 * Voice-agent state machine, ported from the vendor demo's voice-agent.js with
 * its measured race fixes kept: first-come-first-served across devices,
 * session-ownership checks on key-up, a 300 ms stale-terminal barrier around
 * restart-while-finishing, and dropping only a restart's displaced RF tail
 * (a naturally draining session keeps accepting the device's late tail). A
 * re-press that replaces a still-flushing session lands its spoken content
 * first (trailing hypothesis as final, orphan rescue, or one onAiText
 * delivery) so only the connection is replaced, never what was said; a
 * re-press with a trailing hypothesis holds that landing for a bounded
 * window so an in-flight final can still arrive. Two device guards cover
 * the link's loss shapes: the mic streams for the whole physical hold, so
 * listening audio silence past 3 s ends the session (the up event was
 * dropped by a BLE/GATT reset — without this the bubble pins in listening
 * forever), and a key-down that never streams audio by 1.5 s is a replayed
 * ghost press and is voided. The
 * speech key types recognized text live; the translation key recognizes, then
 * hands the accumulated source text to an injected translator and types the
 * translated result once; M keys dispatch configurable actions.
 */

import { SCT_ERR } from '@deepseek-ai/dsh-experimental-device-sdk'
import type { UMouseSdk } from '@deepseek-ai/dsh-experimental-device-sdk'
import { TYPING_ACCESS_DENIED, type TyperSurface } from './typer-handle.ts'
import type { AsrSession, AsrSessionFactory, AsrSessionState } from './asr-session.ts'

/** Keys that start a recognition session. */
export type VoiceKey = 'speech' | 'translation' | 'ai'

/** Configurable action for one M key (index 1..n). */
export type MKeyAction = 'disabled' | 'enter' | 'copy' | 'paste-last' | 'desktop' | 'link' | 'screenshot' | 'voice' | 'translate'

/**
 * Resolve the keyTap virtual-key sequence for the show-desktop action.
 * @param platform - process platform the agent runs on.
 * @returns Win+D VK codes on win32; the F11 VK code elsewhere — macOS's default show-desktop
 * shortcut, so a user-remapped Mission Control binding will not fire.
 */
export function showDesktopKeys(platform: NodeJS.Platform): number[] {
  return platform === 'win32' ? [0x5b, 0x44] : [0x7a] // VK_LWIN+VK_D vs VK_F11
}

/** Per-device preference overlay; missing fields fall through to the global accessors. */
export interface DevicePrefs {
  /** Recognition language code override. */
  language?: string
  /** Live-translation source language code override. */
  translationSource?: string
  /** Live-translation target language code override. */
  translationTarget?: string
  /** Punctuation preference; reserved until the recognition engine exposes the parameter. */
  punctuate?: boolean
  /** What the speech hardware key starts. */
  speechKeyMode?: 'input' | 'translate'
  /** What the AI hardware key triggers. */
  aiKeyAction?: 'chat' | 'disabled'
  /** M-index → action overrides. */
  keyBindings?: Record<number, MKeyAction>
  /** Link URL override for the M-key `link` action. */
  mKeyLinkTarget?: string
}

/** All keys the agent reacts to. */
export type AgentKey = VoiceKey | 'ai' | 'm' | 'capture' | 'raw'

/** Agent behavior knobs; mutable settings arrive as accessors read per use. */
export interface VoiceAgentOptions {
  /** Recognition language code passed to `asr.start`; default `zh`. */
  language?: (() => string | undefined) | undefined
  /** Accent passed to `asr.start`; default `mandarin`. */
  accent?: (() => string | undefined) | undefined
  /** M-index → action; missing indexes are disabled. */
  keyBindings?: (() => Record<number, MKeyAction> | undefined) | undefined
  /** Global link URL fallback for the M-key `link` action; devices override it. */
  mKeyLinkTarget?: (() => string | undefined) | undefined
  /**
   * Opens one capture session for the M-key `screenshot` action; returns the
   * vendor `SCT_ERR` code — the agent swallows `BUSY` (an in-flight session
   * owns the trigger) and logs every other nonzero. Absent wiring fails each
   * press with `NOT_CONNECTED` instead of throwing.
   */
  startCapture?: ((trigger: string) => number) | undefined
  /** Live-translation source language code; read per translation-key press. */
  translationSource?: (() => string | undefined) | undefined
  /** Live-translation target language code; read per translation-key press. */
  translationTarget?: (() => string | undefined) | undefined
  /** Per-device overlay resolved for the pressing device; absent when none is stored. */
  devicePrefs?: ((dev?: string  ) => DevicePrefs | undefined) | undefined
  /** Replaces the info/warn/error sink. */
  log?: (level: 0 | 1 | 2, message: string) => void
  /** Replaces `Date.now` for the stale-terminal barrier. */
  now?: () => number
  /** One-shot timer seam for the AI-key hold window; defaults to `setTimeout`. */
  schedule?: ((ms: number, fn: () => void) => () => void) | undefined
  /** AI-key hold threshold in milliseconds: hold at least this long to open the voice session. */
  holdMs?: number | undefined
}

/** Consumer callbacks; `onText`/`onState` feed the UI surface. */
export interface VoiceAgentCallbacks {
  /** Active key changed (null when idle). */
  onKey?(active: VoiceKey | null): void
  /** ASR terminal/progress state name (IDLE/CONNECTING/…/FINISHED…). */
  onState?(state: AsrSessionState): void
  /** Recognized text; finals accumulate per session. */
  onText?(kind: 'intermediate' | 'final', text: string, translation?: string): void
  /** ASR error code and message. */
  onError?(code: string, message: string): void
  /** AI hardware key session finished with recognized text; fired once per session, never for empty text. */
  onAiText?(text: string, dev?: string): void
  /**
   * AI hardware key released as a click (inside the hold window): the wake
   * signal. A held press never fires it — recognition owns that path and the
   * chat surface arrives with the recognized text.
   */
  onAiTap?(dev?: string): void
  /**
   * The M-key `link` action validated a stored URL and asks the host to
   * project it; the desktop process opens it in the system browser. Fires once
   * per qualifying press, after the http/https validation passed.
   */
  onMKeyLink?(url: string, dev?: string): void
  /**
   * A typing session could not start because macOS denies the app the
   * Accessibility trust text injection requires. Fired once per press, before
   * the ASR session opens; the UI surfaces the missing permission while the
   * user still holds the key.
   */
  onTypingPermissionDenied?(dev?: string): void
}

const TERMINALS = new Set<AsrSessionState>(['disconnected', 'finished', 'failed', 'cancelled'])

/** How long after a restart displaces a still-draining session the RF pipeline
 * may keep delivering that session's tail — those bytes belong to the replaced
 * utterance and must not splice into the new one. */
const STALE_AUDIO_GATE_MS = 300

/** How long a re-press waits for the replaced session's trailing final before
 * landing the latest hypothesis instead: long-sentence finals run 1-3 s behind
 * the speech, so the window trades new-session latency for first-utterance
 * completeness. */
const FINAL_WAIT_MS = 300

/** The mic streams while the key is physically held (same hardware as the
 * reference client measured: first audio 14-67 ms after press, ~31 ms per
 * block) and stops the instant it releases — so a listening session whose
 * audio has been silent this long is a released key whose up event the BLE
 * link dropped (mac GATT resets mid-press). End it naturally instead of
 * leaving the bubble pinned in listening. Short BLE jitter gaps stay under
 * 1 s; 3 s is the reference client's conservative tier. */
const RELEASE_AUDIO_GAP_MS = 3_000

/** Sentinel poll cadence. */
const SENTINEL_TICK_MS = 300

/** A real press streams audio within milliseconds; a key-down that produced
 * none by this deadline is a replayed ghost down (BLE reconnects replay old
 * press events) with no physical key behind it — void the session. */
const GHOST_KEY_MS = 1_500

/**
 * Orchestrate one recognition session at a time across the vendor stack.
 */
export class VoiceAgent {
  private active: VoiceKey | null = null
  private ending = false
  private engineReady = false
  private device = ''
  private lastFinal = ''
  /** Latest interim hypothesis of the active session's current sentence; lands as its final when a re-press replaces the session. */
  private lastIntermediate = ''
  private fedBytes = 0
  private staleBarrierUntil = 0
  /** Late RF tail of a session a restart displaced is dropped until this instant. */
  private staleAudioUntil = 0
  /** The press waiting out the trailing-final window; its session starts when the window closes. */
  private pendingRestart: { key: VoiceKey; dev: string | undefined } | undefined
  /** Cancel for the restart landing wait. */
  private restartLandingStop: (() => void) | undefined
  /** Whether the active session ever accepted audio; the ghost guard and the sentinel share this predicate. */
  private audioSeen = false
  /** When the active session last accepted audio (now() scale). */
  private lastAudioAt = 0
  /** Cancel for the listening sentinel tick. */
  private sentinelStop: (() => void) | undefined
  /** Cancel for the ghost-down deadline; disarmed by the session's first audio. */
  private ghostKeyStop: (() => void) | undefined
  private mVoiceActive: number | null = null
  private mVoiceKey: VoiceKey = 'speech'
  /** M-key indexes whose down arrived; an up without one is a quick click. */
  private mDownSeen = new Set<number>()
  /** Session key each physical voice key currently owns, so a mid-press mode flip cannot mispair key-up. */
  private physicalSession = new Map<'speech' | 'translation' | 'ai', VoiceKey>()
  private started = false
  /** Recognized sentences whose translation never arrived; typed as source text at session end. */
  private orphanedSentences: string[] = []
  private session: AsrSession | null = null
  /** Pending AI-key hold timer; armed on press, disarmed by release or stop. */
  private aiHoldStop: (() => void) | undefined
  /** The typing channel was refused this press; reported after the press-start reset. */
  private typingDenied = false
  private readonly schedule: NonNullable<VoiceAgentOptions['schedule']>
  /** AI-key hold threshold: hold this long before the press opens the voice session. */
  private readonly holdMs: number
  private readonly r: {
    language: () => string | undefined
    accent: () => string | undefined
    keyBindings: () => Record<number, MKeyAction> | undefined
    mKeyLinkTarget: () => string | undefined
    startCapture: (trigger: string) => number
    translationSource: () => string | undefined
    translationTarget: () => string | undefined
    devicePrefs: (dev?: string  ) => DevicePrefs | undefined
    log: (level: 0 | 1 | 2, message: string) => void
    now: () => number
  }

  /**
   * @param sdk - key-event and audio source.
   * @param createAsrSession - per-key-press recognition-session factory.
   * @param typer - focused-window typing.
   * @param options - language, bindings, translator, and test seams.
   * @param callbacks - consumer surface for keys, states, text, and errors.
   */
  constructor(
    private readonly sdk: UMouseSdk,
    private readonly createAsrSession: AsrSessionFactory,
    private readonly typer: TyperSurface,
    options: VoiceAgentOptions = {},
    private readonly callbacks: VoiceAgentCallbacks = {},
  ) {
    this.r = {
      language: options.language ?? (() => undefined),
      accent: options.accent ?? (() => undefined),
      keyBindings: options.keyBindings ?? (() => undefined),
      mKeyLinkTarget: options.mKeyLinkTarget ?? (() => undefined),
      startCapture: options.startCapture ?? (() => SCT_ERR.NOT_CONNECTED),
      translationSource: options.translationSource ?? (() => undefined),
      translationTarget: options.translationTarget ?? (() => undefined),
      devicePrefs: options.devicePrefs ?? (() => undefined),
      log: options.log ?? (() => {}),
      now: options.now ?? Date.now,
    }
    this.holdMs = options.holdMs ?? 300
    this.schedule = options.schedule ?? ((ms, fn) => {
      const timer = setTimeout(fn, ms)
      return () => { clearTimeout(timer) }
    })
  }

  /**
   * Merge the global accessors with the pressing device's overlay; missing
   * overlay fields and absent devices fall through to the global values.
   * @param dev - pressing device id when the frame carried one.
   * @returns the effective preference view for this press.
   */
  private prefs(dev?: string): {
    language: string | undefined
    translationSource: string | undefined
    translationTarget: string | undefined
    keyBindings: Record<number, MKeyAction> | undefined
    mKeyLinkTarget: string | undefined
    speechKeyMode: 'input' | 'translate'
    aiKeyAction: 'chat' | 'disabled'
  } {
    const overlay = dev === undefined || dev === '' ? undefined : this.r.devicePrefs(dev)
    // The stored pair can be equal (dirty data the pickers cannot write); the
    // wire would run that as an identity translation. Fall the target back to
    // the first other language, mirroring the section's read heal.
    const translationSource = overlay?.translationSource ?? this.r.translationSource() ?? 'zh'
    const storedTarget = overlay?.translationTarget ?? this.r.translationTarget() ?? 'en'
    const translationTarget = storedTarget === translationSource
      ? (translationSource === 'zh' ? 'en' : 'zh')
      : storedTarget
    return {
      language: overlay?.language ?? this.r.language(),
      translationSource,
      translationTarget,
      keyBindings: overlay?.keyBindings ?? this.r.keyBindings(),
      mKeyLinkTarget: overlay?.mKeyLinkTarget ?? this.r.mKeyLinkTarget(),
      speechKeyMode: overlay?.speechKeyMode ?? 'input',
      aiKeyAction: overlay?.aiKeyAction ?? 'chat',
    }
  }

  /** Mark the ASR engine credentials as injected; sessions may start. */
  markEnginesReady(): void {
    this.engineReady = true
  }

  /** Subscribe to SDK and ASR events. */
  start(): void {
    if (this.started) return
    this.started = true
    this.sdk.on('message', (json, id) =>{  this.onMessage(json, id) })
    this.sdk.on('audio', (pcm, len, id) =>{  this.onAudio(pcm, len, id) })
  }

  /** Unsubscribe listeners; SDK teardown stays with the shutdown module. */
  stop(): void {
    if (!this.started) return
    this.started = false
    this.aiHoldStop?.()
    this.aiHoldStop = undefined
    this.restartLandingStop?.()
    this.restartLandingStop = undefined
    this.pendingRestart = undefined
    this.sentinelStop?.()
    this.sentinelStop = undefined
    this.ghostKeyStop?.()
    this.ghostKeyStop = undefined
    this.sdk.removeAllListeners('message')
    this.sdk.removeAllListeners('audio')
    this.session?.cancel()
    this.session = null
  }

  /** Reset session state after the SDK stopped delivering. */
  reset(): void {
    this.active = null
    this.ending = false
    this.mVoiceActive = null
    this.orphanedSentences = []
    this.restartLandingStop?.()
    this.restartLandingStop = undefined
    this.pendingRestart = undefined
    this.sentinelStop?.()
    this.sentinelStop = undefined
    this.ghostKeyStop?.()
    this.ghostKeyStop = undefined
  }

  /**
   * Entry for key events (real SDK JSON or simulated); other frames ignored.
   * @param json - raw SDK message frame.
   * @param id - source device id (SN when resolved).
   */
  onMessage(json: string, id: string): void {
    let o: { type?: unknown; key?: unknown; action?: unknown; index?: unknown; code?: unknown }
    try {
      o = JSON.parse(json) as typeof o
    } catch {
      // A malformed key frame carries no press to act on; dropping it silently
      // would hide the user's dead press from every diagnostic channel.
      this.r.log(1, `按键帧解析失败，已忽略：${json.slice(0, 80)}`)
      return
    }
    if (o.type !== 'keyEvent' || typeof o.key !== 'string' || typeof o.action !== 'string') return
    const index = typeof o.index === 'number' ? o.index : 0
    const key = o.key as AgentKey
    if (key === 'ai') {
      const dev = id || undefined
      if (o.action === 'down' || o.action === 'click') {
        if (this.prefs(dev).aiKeyAction !== 'chat') {
          this.r.log(0, `【按键】AI 键 ${o.action} → 已禁用`)
          return
        }
        // Some firmwares re-emit a click after the down/up pair; a click while a
        // press-pair hold owns the key or a session is still flushing must not
        // re-arm the hold.
        if (o.action === 'click' && (this.physicalSession.has('ai') || (this.active === 'ai' && this.ending))) {
          this.r.log(0, '【按键】AI 键 click（伴随 down/up，忽略）')
          return
        }
        // The wake signal rides the click decision: a quick release never opens
        // a session, so a click wakes without a bubble or recognition.
        if (o.action === 'click') {
          this.callbacks.onAiTap?.(dev)
          this.r.log(0, '【按键】AI 键 click → 唤醒')
          return
        }
        // A draining session (ending) yields to the press: the hold timer's
        // beginSession restarts it and lands its spoken content. Only a
        // genuinely recording session keeps the key exclusive.
        if (this.active !== null && !this.ending) {
          this.r.log(1, `忽略 AI 键按下：会话进行中（${this.active}）`)
          return
        }
        this.r.log(0, '【按键】AI 键 down → 按住判定中')
        this.physicalSession.set('ai', 'ai')
        this.aiHoldStop = this.schedule(this.holdMs, () => {
          this.aiHoldStop = undefined
          if (!this.physicalSession.has('ai')) return
          this.r.log(0, '【按键】AI 键按住 → AI 对话（按住说话）')
          // A hold speaks into the chat surface, so the window must rise at
          // hold judgment, not after the utterance lands: the delivery chain
          // may early-return on workspace state and leave both the wake and
          // the text dead (2026-12-02 default-workspace-deleted incident).
          // The wake rides the host-side aiWake projection the desktop poll
          // turns into a window raise, independent of any page state.
          this.callbacks.onAiTap?.(dev)
          this.beginSession('ai', dev)
        })
      } else if (o.action === 'up' && this.physicalSession.has('ai')) {
        this.aiHoldStop?.()
        this.aiHoldStop = undefined
        if (this.active === 'ai' && !this.ending) {
          this.r.log(0, '【按键】AI 键 up → 结束录音')
          this.endSession(this.physicalSession.get('ai') ?? 'ai', dev)
        } else if (this.active === null) {
          this.r.log(0, '【按键】AI 键 up（判定窗内）→ 单击唤醒，不发起识别')
          this.callbacks.onAiTap?.(dev)
        } else {
          // The drained session still owns `active`; a tap-length press during
          // its grace window neither re-stops it (already stopping) nor wakes.
          // The firmware's trailing click may still wake — tap-to-wake stays
          // consistent with a press outside any session.
          this.r.log(0, '【按键】AI 键 up（收尾期判定窗内）→ 丢弃')
        }
        this.physicalSession.delete('ai')
      }
      return
    }
    if (key !== 'speech' && key !== 'translation' && key !== 'm') {
      // Keys outside the handled set (capture/raw passthrough) are surfaced
      // for diagnosis: raw codes reveal firmware keys the SDK has not mapped.
      const code = typeof o.code === 'number' ? ` code=0x${o.code.toString(16)}` : ''
      this.r.log(0, `未处理的按键 ${key} ${o.action}${index ? ` (M${index})` : ''}${code}`)
      return
    }
    this.onKeyEvent(key, o.action, index, id || undefined)
  }

  /**
   * Whether no session is live or draining. The in-place typer swap's idle
   * gate: a live or draining session may still be using the vendor typing
   * thread, so the swap must wait for the gap between utterances.
   * @returns true when a swap may proceed now.
   */
  isIdle(): boolean {
    return this.active === null && !this.ending
  }

  /**
   * Dispatch one key event.
   * @param key - physical key name.
   * @param action - down / up / hold / click.
   * @param index - M-key position (1..n); 0 for non-M keys.
   * @param dev - source device identity; empty for simulated input.
   */
  onKeyEvent(key: AgentKey, action: string, index: number, dev?: string): void {
    if (key === 'speech' || key === 'translation') {
      if (action === 'down') {
        const sessionKey = key === 'speech' && this.prefs(dev).speechKeyMode === 'translate' ? 'translation' : key
        this.physicalSession.set(key, sessionKey)
        this.beginSession(sessionKey, dev)
      } else if (action === 'up') {
        this.endSession(this.physicalSession.get(key) ?? key, dev)
        this.physicalSession.delete(key)
      }
      return
    }
    if (key === 'm' && action === 'down') {
      this.r.log(0, `【按键】M${String(index)} down → 绑定：${(this.r.keyBindings() ?? {})[index] ?? 'disabled'}`)
      this.mDownSeen.add(index)
      this.onMDown(index, dev)
      return
    }
    if (key === 'm' && action === 'up') {
      this.r.log(0, `【按键】M${String(index)} up`)
      if (this.mDownSeen.delete(index)) this.onMUp()
      else this.onMShortClick(index, dev)
    }
  }

  /**
   * Audio ingress: gated by session state, ownership-diagnosed once per session.
   * @param pcm - 16 kHz mono 16-bit PCM buffer.
   * @param len - byte length of valid audio in `pcm`.
   * @param id - source device id, for the once-per-session ownership diagnostic.
   */
  onAudio(pcm: Buffer, len: number, id?: string): void {
    if (this.active === null) return
    // The drain window exists for the device's late tail (100-300 ms of RF
    // pipeline after key-up), so a naturally ending session keeps accepting;
    // only a restart's displaced tail is dropped — it belongs to the replaced
    // utterance and would splice into the next sentence.
    if (this.r.now() < this.staleAudioUntil) return
    if (id !== undefined && id !== '' && this.device !== '' && id !== this.device) {
      this.r.log(1, `音频来源(${id})与按键设备(${this.device})不一致，识别结果可能非所按鼠标`)
      return
    }
    if (this.session === null) return
    const rc = this.session.appendAudio(pcm, len)
    if (rc === 0) {
      this.fedBytes += len
      this.audioSeen = true
      this.lastAudioAt = this.r.now()
      this.ghostKeyStop?.()
      this.ghostKeyStop = undefined
    } else this.r.log(1, `appendAudio 被拒(${rc})`)
  }

  /**
   * The listening sentinel: the mic streams for the whole physical hold, so
   * audio silence past {@link RELEASE_AUDIO_GAP_MS} is a release whose up
   * event the BLE link dropped (or a dead link the press depends on) — end
   * the session through the normal drain so what was recognized is
   * delivered and the bubble closes, instead of pinning it in listening
   * forever. A real up event makes the sentinel a no-op through the ending
   * guard.
   */
  private ensureSentinel(): void {
    if (this.sentinelStop !== undefined) return
    const tick = (): void => {
      this.sentinelStop = this.schedule(SENTINEL_TICK_MS, tick)
      if (this.active === null || this.ending || !this.audioSeen) return
      if (this.r.now() - this.lastAudioAt < RELEASE_AUDIO_GAP_MS) return
      this.sentinelStop?.()
      this.sentinelStop = undefined
      this.r.log(1, `音频断流超 ${RELEASE_AUDIO_GAP_MS}ms，判定松手（up 事件可能丢失），自动收尾`)
      this.endSession(this.active, this.device === '' ? undefined : this.device)
    }
    this.sentinelStop = this.schedule(SENTINEL_TICK_MS, tick)
  }

  /** Wire one fresh session's events into the state machine. */
  private wireSession(session: AsrSession): void {
    session.on('state', (st) => { this.onAsrState(st) })
    session.on('intermediate', (text) => { this.onAsrText('intermediate', text) })
    session.on('final', (text, translation) => { this.onAsrText('final', text, translation) })
    session.on('error', (code, message) => {
      // A protocol parse failure is non-fatal — the session keeps listening
      // behind it. Surfacing it as the bubble's error phase would strand the
      // live session behind a terminal-looking phase until it settles.
      if (code === 'protocol') {
        this.r.log(1, `忽略无法解析的服务端帧：${message}`)
        return
      }
      this.callbacks.onError?.(code, message)
    })
  }

  private onMDown(index: number, dev?: string): void {
    const action = (this.prefs(dev).keyBindings ?? {})[index] ?? 'disabled'
    if (action === 'disabled') {
      this.r.log(0, `【按键】M${String(index)} 按下未配置（disabled）`)
      return
    }
    if (action === 'voice' || action === 'translate') {
      // Session-typed actions pair down with the matching up; translate reuses
      // the translation key's live-interpreted session.
      this.mVoiceActive = index
      this.mVoiceKey = action === 'voice' ? 'speech' : 'translation'
      this.beginSession(action === 'voice' ? 'speech' : 'translation', dev)
      return
    }
    // One-shot actions fire on down.
    this.runMKeyAction(action, dev)
  }

  private onMUp(): void {
    if (this.mVoiceActive !== null) {
      this.mVoiceActive = null
      const key = this.mVoiceKey
      this.mVoiceKey = 'speech'
      this.endSession(key)
    }
  }

  /**
   * A key-up with no matching down: the firmware reports the M key's down only
   * past a hold threshold, so a quick click surfaces as a lone up. One-shot
   * actions fire on it; session actions and `disabled` have nothing to run.
   * @param index - M-key position.
   * @param dev - source device identity.
   */
  private onMShortClick(index: number, dev?: string): void {
    const action = (this.prefs(dev).keyBindings ?? {})[index] ?? 'disabled'
    if (action !== 'enter' && action !== 'copy' && action !== 'paste-last' && action !== 'desktop' && action !== 'link' && action !== 'screenshot') {
      if (action === 'disabled') this.r.log(0, `【按键】M${String(index)} 短按未配置（disabled）`)
      return
    }
    this.r.log(0, `【按键】M${String(index)} 短按 → ${action}`)
    this.runMKeyAction(action, dev)
  }

  private beginSession(key: VoiceKey, dev?: string): void {
    // First-come-first-served across devices: another device's press is ignored.
    if (this.active !== null && !this.ending && dev !== undefined && this.device !== '' && dev !== this.device) {
      this.r.log(1, `忽略 ${key} 按下（${dev}）：会话归属设备为 ${this.device}`)
      return
    }
    if (!this.engineReady) {
      this.r.log(2, '引擎配置未就绪，本次按键不发起识别')
      return
    }
    if (this.active !== null) {
      if (this.pendingRestart !== undefined || this.lastIntermediate === '') {
        // No trailing hypothesis to wait for, or a press is already waiting
        // out a restart: waits never queue — the newest press lands now.
        this.finishRestart(key, dev)
        return
      }
      // Restart-while-finishing with a trailing hypothesis: its final may
      // still be in flight (long-sentence finals run 1-3 s behind the
      // speech), and landing now would truncate the first utterance. Hold
      // the restart for a bounded window — finals arriving meanwhile type
      // through the normal path and clear the trailing text, and the old
      // session's own terminal closes it out — then land whatever remains.
      // The audio gate covers the window plus the post-restart tail, so the
      // second utterance's head cannot splice into the replaced connection.
      this.pendingRestart = { key, dev: dev === undefined ? undefined : dev }
      this.staleAudioUntil = this.r.now() + FINAL_WAIT_MS + STALE_AUDIO_GATE_MS
      this.restartLandingStop = this.schedule(FINAL_WAIT_MS, () => {
        this.restartLandingStop = undefined
        const pending = this.pendingRestart
        this.pendingRestart = undefined
        if (pending !== undefined) this.finishRestart(pending.key, pending.dev)
      })
      return
    }
    this.startNewSession(key, dev)
  }

  /**
   * Land the replaced session's spoken content, cancel its connection, and
   * arm the stale-terminal barrier, then open the pressed session.
   */
  private finishRestart(key: VoiceKey, dev?: string): void {
    this.restartLandingStop?.()
    this.restartLandingStop = undefined
    this.pendingRestart = undefined
    this.landSpokenContent()
    this.staleBarrierUntil = this.r.now() + 300
    this.staleAudioUntil = this.r.now() + STALE_AUDIO_GATE_MS
    this.session?.cancel()
    this.session = null
    this.active = null
    this.startNewSession(key, dev)
  }

  private startNewSession(key: VoiceKey, dev?: string): void {
    if (key !== 'ai') {
      // Both typing keys type live: speech feeds recognition, translation feeds
      // per-sentence translations from the same final pipeline. An 'ai' session
      // never touches the typer — its text leaves through onAiText instead.
      const rc = this.typer.sessionBegin()
      // -4 carries two meanings across platforms: macOS denies the Accessibility
      // trust injection needs, while Windows rejects SendInput for an elevated
      // target window (UIPI) — a different cause with a different remedy. Only
      // macOS maps onto the permission-denial reporting; Windows keeps the
      // generic failure log.
      if (rc === TYPING_ACCESS_DENIED && process.platform === 'darwin') {
        // The OS refused the app the Accessibility trust injection needs: no
        // typed output can appear this press. Report after `onKey` below — the
        // press-start reset in the tracker must run first, or it clears the
        // flag this callback sets within the same tick.
        this.typingDenied = true
        this.r.log(2, `sessionBegin 失败(${rc})：未获得辅助功能授权`)
      } else if (rc !== 0) this.r.log(2, `sessionBegin 失败(${rc})`)
    }
    this.active = key
    this.ending = false
    if (dev !== undefined) this.device = dev
    this.fedBytes = 0
    this.lastFinal = ''
    this.lastIntermediate = ''
    this.orphanedSentences = []
    this.audioSeen = false
    this.lastAudioAt = 0
    // A real press streams audio within milliseconds; none by this deadline
    // is a replayed ghost down with no physical key behind it — void it
    // quietly instead of waiting out the ASR's zero-response tier.
    this.ghostKeyStop?.()
    this.ghostKeyStop = this.schedule(GHOST_KEY_MS, () => {
      this.ghostKeyStop = undefined
      if (this.active === null || this.ending || this.audioSeen) return
      this.r.log(1, '按键后无音频到达，判定为重放的幽灵按下，作废会话')
      this.session?.cancel()
    })
    this.ensureSentinel()
    this.callbacks.onKey?.(key)
    if (this.typingDenied) {
      this.typingDenied = false
      this.callbacks.onTypingPermissionDenied?.(dev)
    }
    const session = this.createAsrSession()
    this.wireSession(session)
    this.session = session
    const prefs = this.prefs(dev)
    const startRc = session.start({
      func: key === 'translation' ? 'translate' : 'input',
      // Translation sessions recognize in the translation source language so
      // lanid and fromlan always agree; typing sessions recognize in the
      // typing language. Each mode owns its own setting.
      lang: key === 'translation' ? prefs.translationSource ?? 'zh' : prefs.language ?? 'zh',
      ...key === 'translation' ? {
        translationSource: prefs.translationSource ?? 'zh',
        translationTarget: prefs.translationTarget ?? 'en',
      } : {},
    })
    if (startRc !== 0) {
      this.session = null
      this.active = null
      if (key !== 'ai') this.typer.sessionAbort()
      this.callbacks.onKey?.(null)
      // A start failure (network down, gateway unreachable) never emits an
      // ASR error event, so the error callback fires here: the bubble shows
      // the failure on every key press instead of only the first one.
      this.callbacks.onError?.(String(startRc), '语音服务连接失败')
      this.r.log(2, `asr.start 失败(${startRc})`)
    }
  }

  /**
   * End-of-restart rescue: the session a quick re-press replaces still owns
   * spoken content. Its trailing sentence's latest hypothesis lands before the
   * connection is cancelled — typed as a final for speech, through the orphan
   * queue as source text for translation, and as one onAiText delivery for AI
   * sessions — so only the connection is replaced, never what was said.
   */
  private landSpokenContent(): void {
    const trailing = this.lastIntermediate
    if (this.active === 'ai') {
      const text = this.lastFinal + trailing
      if (text !== '') {
        this.callbacks.onAiText?.(text, this.device === '' ? undefined : this.device)
      }
      return
    }
    if (this.active === 'translation') {
      if (trailing !== '') this.orphanedSentences.push(trailing)
      this.flushOrphanedSentences()
    } else if (trailing !== '') {
      const rc = this.typer.feedFinal(trailing)
      if (rc !== 0) this.r.log(1, `收尾定稿失败(${rc})`)
    }
    // Commit the typed content instead of rolling the session back.
    const rc = this.typer.sessionEnd()
    if (rc !== 0) this.r.log(1, `sessionEnd 返回 ${rc}`)
  }

  private endSession(key: VoiceKey, dev?: string): void {
    if (this.active !== key) {
      this.r.log(1, `忽略 ${key} 抬起：当前会话为 ${this.active ?? '空闲'}`)
      return
    }
    // Ownership: another device's key-up must not cut the owning session.
    if (dev !== undefined && this.device !== '' && dev !== this.device) {
      this.r.log(1, `忽略 ${key} 抬起（${dev}）：会话归属设备为 ${this.device}`)
      return
    }
    const rc = this.session?.stop() ?? -4
    if (rc !== 0) this.r.log(1, `asr.stop 返回 ${rc}`)
    // The release was observed (up or sentinel); the sentinel's job is done
    // and the ghost deadline belongs to the pre-audio phase of a hold.
    this.sentinelStop?.()
    this.sentinelStop = undefined
    this.ghostKeyStop?.()
    this.ghostKeyStop = undefined
    // active stays: finals may still arrive inside the engine grace window.
    this.ending = true
  }

  private onAsrState(st: AsrSessionState): void {
    if (TERMINALS.has(st) && this.r.now() < this.staleBarrierUntil) {
      this.r.log(1, `已忽略旧会话迟到终态 ${st}（重按屏障期内）`)
      return
    }
    this.callbacks.onState?.(st)
    if (TERMINALS.has(st)) {
      this.session = null
      const wasKey = this.active
      const wasDevice = this.device
      if (wasKey === 'speech' || wasKey === 'translation') {
        // Both typing keys pair the typer session the press opened: finished
        // commits it, failed rolls it back (a failed translation therefore
        // loses its feedFinal'd translations but keeps typeText'd orphan
        // sources — the stateless primitive is not session-scoped). Orphans
        // flush before the close, symmetric with the restart landing.
        if (wasKey === 'translation') this.flushOrphanedSentences()
        const rc = st === 'finished' ? this.typer.sessionEnd() : this.typer.sessionAbort()
        if (rc !== 0) this.r.log(1, `typer 收尾返回 ${rc}`)
      }
      this.r.log(0, `会话结束（${st}，共喂 ${this.fedBytes} 字节）`)
      this.active = null
      this.ending = false
      this.callbacks.onKey?.(null)
      this.sentinelStop?.()
      this.sentinelStop = undefined
      this.ghostKeyStop?.()
      this.ghostKeyStop = undefined
      if (this.pendingRestart !== undefined) {
        // The waited-for terminal arrived: the old session closed itself and
        // its finals landed through the normal path, so the pending restart
        // owes only the new session its start.
        const pending = this.pendingRestart
        this.restartLandingStop?.()
        this.restartLandingStop = undefined
        this.pendingRestart = undefined
        this.startNewSession(pending.key, pending.dev)
      }
      if (wasKey === 'ai' && st === 'finished' && this.lastFinal !== '') {
        this.callbacks.onAiText?.(this.lastFinal, wasDevice === '' ? undefined : wasDevice)
      }
    }
  }

  /**
   * End-of-session rescue: sentences that were recognized but whose
   * translation never arrived type as source text, so a mid-sentence key-up
   * or a failing stream never swallows what was already said.
   */
  private flushOrphanedSentences(): void {
    if (this.orphanedSentences.length === 0) return
    const source = this.orphanedSentences.join('')
    this.orphanedSentences = []
    const rc = this.typer.typeText(source)
    if (rc !== 0) this.r.log(1, `typeText 返回 ${rc}`)
  }

  private onAsrText(kind: 'intermediate' | 'final', text: string, translation?: string): void {
    this.callbacks.onText?.(kind, text, translation)
    if (kind === 'final') {
      this.lastFinal += text
      // The final supersedes the hypothesis it converged from; a stale
      // intermediate here would re-append the just-finalized sentence when a
      // re-press landing concatenates the trailing hypothesis onto the finals.
      this.lastIntermediate = ''
    } else this.lastIntermediate = text
    if (this.active === null) return
    if (this.active === 'translation') {
      // Live translation: each finished sentence's translation types at once;
      // a final without its translation waits in the orphan queue for the
      // end-of-session rescue.
      if (kind === 'final') {
        if (translation !== undefined) {
          this.lastFinal = this.lastFinal.slice(0, this.lastFinal.length - text.length) + translation
          const rc = this.typer.feedFinal(translation)
          if (rc !== 0) this.r.log(1, `feed_final 失败(${String(rc)})`)
        } else {
          this.orphanedSentences.push(text)
        }
      }
      return
    }
    if (this.active === 'ai') return // finals only accumulate; the terminal hands the text to onAiText
    const rc = kind === 'final' ? this.typer.feedFinal(text) : this.typer.feedPartial(text)
    if (rc !== 0) this.r.log(1, `feed_${kind} 失败(${rc})`)
  }

  /**
   * Paste the accumulated finals of the last session (M-key `paste-last`).
   * @returns the typer return code (`-1` when nothing accumulated).
   */
  pasteLast(): number {
    if (this.lastFinal === '') return -1
    return this.typer.pasteText(this.lastFinal)
  }

  /** Execute one one-shot M-key action. */
  private runMKeyAction(action: 'enter' | 'copy' | 'paste-last' | 'desktop' | 'link' | 'screenshot', dev?: string): void {
    if (action === 'enter') this.typer.enter(1)
    else if (action === 'copy') this.typer.copy()
    else if (action === 'desktop') {
      const rc = this.typer.keyTap(showDesktopKeys(process.platform))
      if (rc !== 0) this.r.log(1, `一键桌面 keyTap 返回 ${rc}`)
    } else if (action === 'screenshot') {
      // BUSY is the SDK's repeat-press contract — a session already runs and
      // owns the trigger; every other nonzero is a real dispatch failure.
      const rc = this.r.startCapture('mouse')
      if (rc !== 0 && rc !== SCT_ERR.BUSY) this.r.log(1, `一键截图发起失败（${rc}）`)
    } else if (action === 'link') this.runLinkAction(dev)
    else this.pasteLast()
  }

  /**
   * Validate the configured link URL and hand it to the `onMKeyLink` consumer;
   * the host projects it and the desktop process opens it. Anything but a
   * parseable http/https URL is dropped with a log — a hand-edited config
   * fails loud at the press instead of at the browser.
   * @param dev - pressing device id, for the per-device URL override.
   */
  private runLinkAction(dev?: string): void {
    const url = this.prefs(dev).mKeyLinkTarget ?? ''
    if (url === '') {
      this.r.log(1, '一键链接未配置网址，本次忽略')
      return
    }
    let protocol: string
    try {
      protocol = new URL(url).protocol
    } catch {
      this.r.log(1, `一键链接网址无法解析（${url.slice(0, 60)}），本次忽略`)
      return
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
      this.r.log(1, `一键链接仅支持 http/https（当前 ${protocol}），本次忽略`)
      return
    }
    this.callbacks.onMKeyLink?.(url, dev)
  }
}
