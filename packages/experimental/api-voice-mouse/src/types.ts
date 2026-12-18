/**
 * Wire types of the generated `voiceMouse` Remote namespace: the whole-state
 * device stream and the DPI dispatch. Client-safe: no Host imports. The
 * device and status shapes mirror the `ctx.voiceMouse` projection owned by
 * voice-input-umouse (`src/mouse-service.ts`); the Host controller maps that
 * projection onto these frames explicitly.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/types
 */

/** One online device row. */
export interface VoiceMouseDevice {
  /** SDK device id (equals the SN once resolved). */
  readonly id: string
  /** Resolved serial number; null rows are transient identities. */
  readonly sn: string | null
  /** Battery percentage (0–100); null while unreported. */
  readonly battery: number | null
  /** Active transport. */
  readonly mode: 'USB' | 'BLE' | '?'
  /** Last hardware-reported DPI value resolved through the deployment gear map; null while no broadcast matched one. */
  readonly dpi: number | null
}

/** One provisioning half's latest outcome. */
export interface VoiceMouseStatus {
  /** Which half of the per-SN provisioning reported. */
  readonly half: 'model' | 'asr'
  /** Outcome classification. */
  readonly state: 'ok' | 'failed'
  /** Human-readable outcome detail. */
  readonly detail: string
}

/** Live voice-session projection the desktop bubble overlay renders. */
export interface VoiceMouseVoice {
  /** Session phase; `idle` before the first session of a run. */
  readonly phase: 'idle' | 'connecting' | 'listening' | 'finished' | 'error'
  /** Which key function the session runs. */
  readonly mode: 'typing' | 'translation' | 'chat'
  /** Latest interim recognition hypothesis; empty until the first interim frame. */
  readonly interim: string
  /** Accumulated finals — typing: recognized text; translation: translated text; chat: recognized text for the AI-key intent. */
  readonly finalText: string
  /** Accumulated source finals; empty in typing mode. */
  readonly sourceText: string
  /** Bubble parking spot. */
  readonly position: 'bottom-right' | 'bottom-center'
  /** The press could not type: macOS denies the app the Accessibility trust text injection requires. */
  readonly permissionDenied: boolean
}

/** One AI-key voice intent: recognized text the client turns into chat input. */
export interface VoiceMouseAiIntent {
  /** Monotonic per run; consumers dedupe on it. */
  readonly seq: number
  /** Recognized text of one finished AI-key session. */
  readonly text: string
  /** Owning device serial number; empty when unresolved. */
  readonly sn: string
  /** Epoch milliseconds the intent was published. */
  readonly at: number
}

/** One AI-key press wake: the key went down, before any hold decision. */
export interface VoiceMouseAiWake {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  readonly seq: number
  /** Epoch milliseconds the press was published. */
  readonly at: number
}

/** One M-key link press: the `link` action validated a stored URL. */
export interface VoiceMouseLinkWake {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  readonly seq: number
  /** Epoch milliseconds the press was published. */
  readonly at: number
  /** Validated http/https URL the desktop process opens. */
  readonly url: string
}

/**
 * One `voiceMouse.watch` frame: the complete device-table and provisioning
 * state, whole-set replacement, so a reconnect's first frame is already the
 * truth.
 */
export interface VoiceMouseFrame {
  readonly type: 'snapshot'
  readonly devices: readonly VoiceMouseDevice[]
  readonly provisioning: readonly VoiceMouseStatus[]
  /** DPI values the deployment gear map knows, ascending. */
  readonly dpiOptions: readonly number[]
  /** Live voice-session projection for the desktop bubble overlay. */
  readonly voice: VoiceMouseVoice
  /** Whether the OS currently permits text injection; absent before the first probe this run. */
  readonly injectionPermitted?: boolean
  /** Whether macOS Screen Recording is granted to the capture helper; darwin-only projection, absent elsewhere and before the first helper state report. */
  readonly screenRecordingPermitted?: boolean
  /** Latest AI-key voice intent; absent before the first one this run. */
  readonly aiIntent?: VoiceMouseAiIntent
  /** Latest AI-key press wake; `seq: 0` until the first press this run. */
  readonly aiWake?: VoiceMouseAiWake
  /** Latest M-key link wake; `seq: 0` until the first press this run. */
  readonly linkWake?: VoiceMouseLinkWake
  /** Latest ScreenTool word conversion; absent until the first task this run. */
  readonly wordProgress?: VoiceMouseWordProgress
  /** Latest host notice the desktop surfaces as an OS notification. */
  readonly notice?: VoiceMouseNotice
  /** Live text-selection (划词) state. */
  readonly textSelection: VoiceMouseTextSelectionValue
}

/** Word-conversion progress riding every state read and watch frame. */
export interface VoiceMouseWordProgress {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  readonly seq: number
  /** `converting` from word_started; `done`/`failed` end the task. */
  readonly phase: 'converting' | 'done' | 'failed'
  /** Epoch milliseconds the phase was published. */
  readonly at: number
  /** Temp file holding the finished DOCX; present on `done` only. */
  readonly path?: string
  /** Display filename of the finished document; present on `done` only. */
  readonly filename?: string
  /** Destination directory for the auto-save; present on `done` only. */
  readonly saveDir?: string
  /** Vendor failure code for the error surface; present on `failed` only. */
  readonly code?: string
}

/** One host notice the desktop turns into an OS notification. */
export interface VoiceMouseNotice {
  /** Monotonic per run; consumers dedupe on it and treat regression as a restart baseline. */
  readonly seq: number
  /** Epoch milliseconds the notice was published. */
  readonly at: number
  /** Which notice to show; the desktop maps each to its localized copy. */
  readonly kind: 'signin-required' | 'helper-failed' | 'screen-permission-required'
}

/** Text-selection (划词翻译) state riding every state read and watch frame. */
export interface VoiceMouseTextSelectionValue {
  /** Whether this build implements the capture pipeline (Windows MVP first). */
  readonly supported: boolean
  /** Master switch; an unset preference reads as enabled (default on). */
  readonly enabled: boolean
  /** Whether a selection translates immediately, skipping the toolbar. */
  readonly autoTranslate: boolean
  /** Whether a phone-login session is open — translation needs its grant. */
  readonly signedIn: boolean
  /** Direction mode: `auto` follows the system language; `pinned` uses the stored pair. */
  readonly mode: 'auto' | 'pinned'
  /** Pinned source language code, `auto` allowed; meaningful in pinned mode. */
  readonly pinnedFrom: string
  /** Pinned target language code; empty until the user picks one. */
  readonly translationTo: string
}

/** One `voiceMouse/textSelectionTranslate` request. */
export interface VoiceMouseTextSelectionTranslateRequest {
  /** Captured selection, length-capped by the caller. */
  readonly text: string
  /** Source language code, `auto` allowed. */
  readonly from: string
  /** Target language code. */
  readonly to: string
}

/** One `voiceMouse/textSelectionTranslate` receipt: the translated text. */
export interface VoiceMouseTextSelectionTranslateValue {
  readonly resultText: string
}

/** One `voiceMouse/state` read: the frame payload without the stream tag. */
export interface VoiceMouseStateValue {
  readonly devices: readonly VoiceMouseDevice[]
  readonly provisioning: readonly VoiceMouseStatus[]
  /** DPI values the deployment gear map knows, ascending. */
  readonly dpiOptions: readonly number[]
  /** Live voice-session projection for the desktop bubble overlay. */
  readonly voice: VoiceMouseVoice
  /** Whether the OS currently permits text injection; absent before the first probe this run. */
  readonly injectionPermitted?: boolean
  /** Whether macOS Screen Recording is granted to the capture helper; darwin-only projection, absent elsewhere and before the first helper state report. */
  readonly screenRecordingPermitted?: boolean
  /** Latest AI-key voice intent; absent before the first one this run. */
  readonly aiIntent?: VoiceMouseAiIntent
  /** Latest AI-key press wake; `seq: 0` until the first press this run. */
  readonly aiWake?: VoiceMouseAiWake
  /** Latest M-key link wake; `seq: 0` until the first press this run. */
  readonly linkWake?: VoiceMouseLinkWake
  /** Latest ScreenTool word conversion; absent until the first task this run. */
  readonly wordProgress?: VoiceMouseWordProgress
  /** Latest host notice the desktop surfaces as an OS notification. */
  readonly notice?: VoiceMouseNotice
  /** Live text-selection (划词) state. */
  readonly textSelection: VoiceMouseTextSelectionValue
}

/** One `voiceMouse/probeInjection` receipt: the freshly probed injection permission. */
export interface VoiceMouseProbeInjectionValue {
  /** The vendor probe's `input_permitted` as re-read by this call. */
  readonly injectionPermitted: boolean
}

/** One `voiceMouse/rebuildTyper` receipt: the in-place swap attempt's outcome. */
export interface VoiceMouseRebuildTyperValue {
  /**
   * `swapped` = the fresh instance is live; `busy` = an utterance is in
   * flight, retry later; `failed` = the candidate did not verify, the old
   * instance keeps serving.
   */
  readonly outcome: 'swapped' | 'busy' | 'failed'
}

/** Target of one `voiceMouse.setDpi` dispatch. */
export interface VoiceMouseSetDpiRequest {
  /** Target device serial number. */
  readonly sn: string
  /** DPI value the deployment gear map knows. */
  readonly dpi: number
}

/** Receipt after the firmware channel accepted the DPI dispatch. */
export interface VoiceMouseSetDpiValue {
  readonly applied: true
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The gear map does not know the DPI value, the serial is not online, or the channel write failed. */
    'voice-mouse/dpi-rejected': { readonly sn: string; readonly dpi: number }
  }
}
