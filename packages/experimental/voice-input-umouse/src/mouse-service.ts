/**
 * The `ctx.voiceMouse` seam: a detachable projection of the online-device
 * table and the per-SN provisioning statuses, plus DPI dispatch through the
 * firmware gear map. The settings surface and the toolbar chip consume it
 * through the api-voice-mouse Remote; the plugin registers one instance
 * while its device stack is active.
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { VoiceBubblePosition, VoiceMouseVoice } from './voice-live.ts'

/** One online device row, detached from the table's internal entry. */
export interface VoiceMouseDevice {
  /** SDK device id (equals the SN once resolved). */
  id: string
  /** Resolved serial number; rows with a null SN are transient identities. */
  sn: string | null
  /** Battery percentage (0–100); null while the firmware has not reported one. */
  battery: number | null
  /** Active transport. */
  mode: 'USB' | 'BLE' | '?'
  /** Last hardware-reported DPI value resolved through the deployment gear map; null while no broadcast matched one. */
  dpi: number | null
}

/** One provisioning half's latest outcome for the most recent SN. */
export interface VoiceMouseStatus {
  /** Which half of the per-SN provisioning reported. */
  half: 'model' | 'asr'
  /** Outcome classification. */
  state: 'ok' | 'failed'
  /** Human-readable outcome detail. */
  detail: string
}

/** Whole-state projection consumed by the settings surface and the desktop bubble poll. */
export interface VoiceMouseSnapshot {
  /** Online devices in arrival order. */
  devices: VoiceMouseDevice[]
  /** Latest provisioning outcome per half. */
  provisioning: VoiceMouseStatus[]
  /** DPI values the deployment gear map knows, ascending. */
  dpiOptions: readonly number[]
  /** Live voice-session projection for the desktop bubble overlay. */
  voice: VoiceMouseVoice
  /** Latest AI-key voice intent; absent before the first one this run. */
  aiIntent?: VoiceMouseAiIntent
  /** Latest AI-key press wake; `seq: 0` until the first press this run. */
  aiWake?: VoiceMouseAiWake
  /** Latest M-key link wake; `seq: 0` until the first press this run. */
  linkWake?: VoiceMouseLinkWake
  /** Latest ScreenTool word conversion; absent until the first task this run. */
  wordProgress?: VoiceMouseWordProgress
  /** Latest host notice the desktop surfaces as an OS notification. */
  notice?: VoiceMouseNotice
  /** Whether the OS currently permits text injection; absent before the first probe this run. */
  injectionPermitted?: boolean
  /** Whether macOS Screen Recording is granted to the capture helper; darwin-only projection, absent elsewhere and before the first helper state report. */
  screenRecordingPermitted?: boolean
  /** Live text-selection (划词) state, read per snapshot from the plugin's preferences. */
  textSelection: VoiceMouseTextSelection
}

/** One AI-key voice intent: the recognized text the client turns into chat input. */
export interface VoiceMouseAiIntent {
  /** Monotonic per run; consumers dedupe on it. */
  seq: number
  /** Recognized text of one finished AI-key session. */
  text: string
  /** Owning device serial number; empty when unresolved. */
  sn: string
  /** Epoch milliseconds the intent was published. */
  at: number
}

/**
 * One AI-key press wake: the key went down, before any hold decision. A run
 * restart resets the sequence to 1, so a consumer reading a lower sequence
 * than its last observed one treats it as a restart baseline, not a new press.
 */
export interface VoiceMouseAiWake {
  /** Monotonic per run; consumers dedupe on it. */
  seq: number
  /** Epoch milliseconds the press was published. */
  at: number
}

/** One M-key link press: the `link` action validated a stored URL. */
export interface VoiceMouseLinkWake {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  seq: number
  /** Epoch milliseconds the press was published. */
  at: number
  /** Validated http/https URL the desktop process opens. */
  url: string
}

/**
 * One ScreenTool word conversion, binary-free: `word_result`'s DOCX payload
 * landed in a host-side temp file, so the projection carries the path and the
 * desktop process performs the copy into the save directory. The `converting`
 * phase has no percentage — the status wire only names discrete states.
 */
export interface VoiceMouseWordProgress {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  seq: number
  /** `converting` from word_started; `done`/`failed` end the task. */
  phase: 'converting' | 'done' | 'failed'
  /** Epoch milliseconds the phase was published. */
  at: number
  /** Temp file holding the finished DOCX; present on `done` only. */
  path?: string
  /** Display filename of the finished document; present on `done` only. */
  filename?: string
  /** Destination directory for the auto-save; present on `done` only. */
  saveDir?: string
  /** Vendor failure code for the error surface; present on `failed` only. */
  code?: string
}

/**
 * One host notice the desktop turns into an OS notification: presses and
 * helper-launch outcomes the user must hear about without opening the app.
 */
export interface VoiceMouseNotice {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  seq: number
  /** Epoch milliseconds the notice was published. */
  at: number
  /** Which notice to show; the desktop maps each to its localized copy. */
  kind: 'signin-required' | 'helper-failed' | 'screen-permission-required'
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Device-stack projection and DPI dispatch for the settings surface. */
    voiceMouse: VoiceMouseService
  }
}

/**
 * The device-stack service seam. Abstract so a composition row naming this
 * package cannot register a hollow service; the plugin provides the active
 * implementation while it owns the device lock.
 */
export abstract class VoiceMouseService extends Service {
  constructor(ctx: Context) {
    if (new.target === VoiceMouseService) {
      throw new Error('voice-input-umouse owns the ctx.voiceMouse implementation; the plugin registers it while the device stack is active')
    }
    super(ctx, 'voiceMouse')
  }

  /**
   * Current detached snapshot; a fresh projection per call.
   * @returns copied devices and provisioning statuses.
   */
  abstract getSnapshot(): VoiceMouseSnapshot

  /**
   * Observe snapshot changes.
   * @param listener - invalidation callback.
   * @returns unsubscribe function.
   */
  abstract subscribe(listener: () => void): () => void

  /**
   * Dispatch one DPI value to one online device through the firmware gear
   * map. Throws for an unmapped DPI value, an unknown serial number, or a
   * failed channel write; the firmware itself does not acknowledge.
   * @param sn - target device serial number.
   * @param dpi - DPI value the deployment gear map knows.
   */
  abstract setDpi(sn: string, dpi: number): void

  /**
   * Re-run the vendor injection-capability probe and publish the result.
   * @returns The freshly probed `input_permitted`; undefined when no probe is wired.
   */
  abstract reprobeInjection(): boolean | undefined

  /**
   * Swap the vendor typer instance in place: same host process, BLE stack and
   * sessions untouched. Guards against a live utterance and commits only a
   * candidate whose fresh probe permits injection.
   * @returns the swap outcome; `swapped` also refreshes `injectionPermitted`.
   */
  abstract rebuildTyper(): 'swapped' | 'busy' | 'failed' | undefined

  /**
   * Translate one text through the SiniCloud text-translate endpoint using
   * the recognizer's token grant.
   * @param text - captured selection, length-capped by the caller.
   * @param from - source language code, `auto` allowed.
   * @param to - target language code.
   * @returns the translated text; rejects with the provider's message.
   */
  abstract translateText(text: string, from: string, to: string): Promise<string>
}

/** Text-selection (划词翻译) state the desktop poll and the settings surface read. */
export interface VoiceMouseTextSelection {
  /** Whether this build implements the capture pipeline (Windows MVP first). */
  supported: boolean
  /** Master switch; an unset preference reads as enabled (default on). */
  enabled: boolean
  /** Whether a selection translates immediately, skipping the toolbar. */
  autoTranslate: boolean
  /** Whether a phone-login session is open — translation needs its grant. */
  signedIn: boolean
  /** Direction mode: `auto` follows the system language; `pinned` uses the stored pair. */
  mode: 'auto' | 'pinned'
  /** Pinned source language code, `auto` allowed; meaningful in pinned mode. */
  pinnedFrom: string
  /** Pinned target language code; empty until the user picks one. */
  translationTo: string
}

/** Mutable projection the plugin's table and provisioning reporter maintain. */
export interface VoiceMouseState {
  /** Device rows; the plugin replaces the array wholesale, then `changed()`. */
  devices: VoiceMouseDevice[]
  /** Provisioning statuses; the reporter replaces same-half rows, then `changed()`. */
  provisioning: VoiceMouseStatus[]
  /** DPI values the deployment gear map knows, ascending; fixed at stack boot. */
  dpiOptions: readonly number[]
  /** Live voice-session projection; the agent callbacks mutate it, then `changed()`. */
  voice: VoiceMouseVoice
  /** Latest AI-key intent; the plugin replaces it, then `changed()`. */
  aiIntent?: VoiceMouseAiIntent
  /** Latest AI-key press wake; `seq: 0` baseline at startup, replaced per press. */
  aiWake?: VoiceMouseAiWake
  /** Latest M-key link wake; `seq: 0` baseline at startup, replaced per press. */
  linkWake?: VoiceMouseLinkWake
  /** Latest word conversion state; replaced per task, then `changed()`. */
  wordProgress?: VoiceMouseWordProgress
  /** Latest host notice; replaced per occurrence, then `changed()`. */
  notice?: VoiceMouseNotice
  /**
   * Whether the OS currently permits text injection (`typer.probe().input_permitted`),
   * refreshed by {@link VoiceMouseService.reprobeInjection}; absent before the
   * first probe this run.
   */
  injectionPermitted?: boolean
  /**
   * Whether macOS Screen Recording is granted to the capture helper, from the
   * helper's own permission preflight. Projected on darwin only; `undefined`
   * on every other platform and until the first helper state report — the
   * settings surface hides its permission hint on exactly that absence.
   */
  screenRecordingPermitted?: boolean
}

/** The active implementation over shared mutable state. */
export class ActiveVoiceMouseService extends VoiceMouseService {
  private readonly listeners = new Set<() => void>()

  /**
   * @param ctx - plugin context owning the stack's lifetime.
   * @param state - shared mutable projection; callers mutate then call {@link changed}.
   * @param dispatchDpi - DPI dispatch; throws on unmapped value, unknown device, or write failure.
   * @param positionOf - live bubble-position preference read per snapshot, so
   * settings edits apply without a service restart; absent keeps the state's field.
   * @param reprobe - vendor probe re-run; refreshes `injectionPermitted` and notifies.
   * @param textSelectionOf - live 划词 preference read per snapshot, so settings
   * edits apply without a service restart.
   * @param runTranslate - SiniCloud text-translate dispatch through the shared
   * token grant; rejects with the provider's message.
   */
  constructor(
    ctx: Context,
    private readonly state: VoiceMouseState,
    private readonly dispatchDpi: (sn: string, dpi: number) => void,
    private readonly positionOf: () => VoiceBubblePosition = () => state.voice.position,
    private readonly reprobe: () => boolean | undefined = () => undefined,
    private readonly rebuild: () => 'swapped' | 'busy' | 'failed' | undefined = () => undefined,
    private readonly textSelectionOf: () => VoiceMouseTextSelection = () => ({ supported: false, enabled: false, signedIn: false, autoTranslate: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '' }),
    private readonly runTranslate: (text: string, from: string, to: string) => Promise<string> = () => Promise.reject(new Error('翻译服务未接线')),
  ) {
    super(ctx)
  }

  getSnapshot(): VoiceMouseSnapshot {
    return {
      devices: this.state.devices.map(device => ({ ...device })),
      provisioning: this.state.provisioning.map(status => ({ ...status })),
      dpiOptions: this.state.dpiOptions,
      voice: { ...this.state.voice, position: this.positionOf() },
      ...this.state.aiIntent === undefined ? {} : { aiIntent: { ...this.state.aiIntent } },
      ...this.state.aiWake === undefined ? {} : { aiWake: { ...this.state.aiWake } },
      ...this.state.linkWake === undefined ? {} : { linkWake: { ...this.state.linkWake } },
      ...this.state.wordProgress === undefined ? {} : { wordProgress: { ...this.state.wordProgress } },
      ...this.state.notice === undefined ? {} : { notice: { ...this.state.notice } },
      ...this.state.injectionPermitted === undefined ? {} : { injectionPermitted: this.state.injectionPermitted },
      ...this.state.screenRecordingPermitted === undefined ? {} : { screenRecordingPermitted: this.state.screenRecordingPermitted },
      textSelection: this.textSelectionOf(),
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  setDpi(sn: string, dpi: number): void {
    this.dispatchDpi(sn, dpi)
  }

  reprobeInjection(): boolean | undefined {
    const permitted = this.reprobe()
    if (permitted !== undefined) {
      this.state.injectionPermitted = permitted
      this.changed()
    }
    return permitted
  }

  rebuildTyper(): 'swapped' | 'busy' | 'failed' | undefined {
    const outcome = this.rebuild()
    if (outcome === 'swapped') {
      // The swap's gate already proved the fresh instance injects; publish the
      // refreshed verdict so the closure loop's next read confirms it.
      const permitted = this.reprobe()
      if (permitted !== undefined) this.state.injectionPermitted = permitted
      this.changed()
    }
    return outcome
  }

  translateText(text: string, from: string, to: string): Promise<string> {
    return this.runTranslate(text, from, to)
  }

  /** Notify observers after a shared-state mutation. */
  changed(): void {
    for (const listener of [...this.listeners]) listener()
  }
}
