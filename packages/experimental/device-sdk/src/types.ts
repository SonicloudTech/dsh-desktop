/** Typed surface of the vendored Shengyun mouse SDK bindings (deps/bindings/*.cjs). */

import type { EventEmitter } from 'node:events'

/** Transport a device is currently attached through (uMouseSdk `connected` payload). */
export const UM_CONN = { USB: 0, BLE: 1 } as const
/** AsrTools session states (the `state` event payload; see ATR_STATE in asr-tools.cjs). */
export const ATR_STATE = {
  IDLE: 0, CONNECTING: 1, CONNECTED: 2, DISCONNECTED: 3,
  FINISHED: 4, FAILED: 5, CANCELLED: 6,
} as const
/** Typer session output modes: live per-character correction or whole-phrase paste. */
export const TYPER_MODE = { PER_CHAR: 0, WHOLE_PHRASE: 1 } as const
/** ScreenTool API result codes (`sct_*` return values; 0 only means accepted). */
export const SCT_ERR = {
  OK: 0, INVALID_PARAM: -1, NOT_CONNECTED: -2, BUSY: -3,
  IO: -4, INTERNAL: -5, REFUSED: -6,
} as const

/** Connection mode number as delivered by the binding (`UM_CONN.USB`/`UM_CONN.BLE`). */
export type UmConnectionMode = 0 | 1

/** One online device as enumerated by `UMouseSdk.deviceList()`. */
export interface UmDeviceListing {
  /** Device identity: hardware SN, or a transient id (`usb-…`/`ble-…`) before SN resolution. */
  id: string
  /** Active transport as a display string. */
  mode: 'USB' | 'BLE' | '?'
}

/** Capability probe result from `Typer.probe()`. */
export interface TyperCaps {
  session_type: number
  text_typing: number
  increment_typing: number
  whole_phrase_paste: number
  ime_guard: number
  /** 0 means the OS has not granted input injection (pre-check form of ACCESS_DENIED). */
  input_permitted: number
  has_xdotool: number
  has_xclip: number
  has_fcitx_remote: number
  ime_tool_path: string
}

/**
 * uMouseSdk device binding: peripheral key events, PCM audio, device queries, and commands.
 * All callbacks fire on the SDK's internal dispatch thread; never block inside them.
 */
export interface UMouseSdk extends EventEmitter {
  version(): string
  isStarted(): boolean
  /** Process-crash reporting toggle; crash logs land in the process cwd. */
  enableCrashReport(enable: boolean): void
  setAudioOutputMode(mode: number): number
  /** Locks the work mode at `start()`; must be called before `start()`. */
  setWorkMode(mode: number): number
  /** Same-model device cap (1–8); must be called before `start()`. */
  setDeviceLimit(ruleId: string | null, maxDevices: number): number
  setChannelPref(pref: number): number
  /** Pins the voice-audio source to one device; null restores first-come-first-served. */
  setAudioSource(deviceId: string | null): number
  audioSource(): string
  /** Registers C-side callbacks and initializes the SDK; `debug` enables internal logs. */
  start(debug?: number): void
  stop(): void
  /** First shutdown step: removes every C-side callback so later close cannot deadlock. */
  unregisterCallbacks(): void
  deviceCount(): number
  deviceId(index: number): string
  connectionMode(deviceId: string): number
  deviceList(): UmDeviceListing[]
  /**
   * Sends a firmware DPI gear byte (not an index and not a DPI number).
   * Firmware never acknowledges: return 1 only means the byte reached the transport.
   */
  setDpi(level: number, deviceId?: string | null): number
  meetingCreate(deviceId?: string | null): number
  meetingDestroy(deviceId?: string | null): number
  meetingPause(deviceId?: string | null): number
  meetingResume(deviceId?: string | null): number
  on(event: 'connected' | 'disconnected', listener: (id: string, mode: UmConnectionMode) => void): this
  /** Discrete device events as a JSON envelope (`{"type":"keyEvent",…}` and friends). */
  on(event: 'message', listener: (json: string, id: string) => void): this
  /** Decoded 16 kHz/16-bit/mono PCM; the Buffer is already copied and safe to retain. */
  on(event: 'audio', listener: (pcm: Buffer, len: number, id: string) => void): this
  on(event: 'rawFrame', listener: (buf: Buffer, len: number, conn: number, id: string) => void): this
  on(event: 'log', listener: (level: number, msg: string) => void): this
}

/** Constructs a `UMouseSdk`. */
export interface UMouseSdkConstructor {
  new(libPath?: string): UMouseSdk
}

/** Module shape exported by `deps/bindings/umouse-sdk.cjs`. */
export interface UMouseSdkModule {
  UMouseSdk: UMouseSdkConstructor
  UM_CONN: typeof UM_CONN
  UM_AUDIO: { PCM: 0; RAW: 1 }
  UM_MODE: { FULL: 0; RAW: 1 }
  UM_CHAN: { AUTO: 0; USB: 1; BLE: 2 }
}

/**
 * AsrTools streaming recognition binding. A handle owns one recognition session at a
 * time; events fire on the library's internal thread.
 */
export interface AsrTools extends EventEmitter {
  version(): string
  /** Installs the server-issued engine credentials JSON; whole-replaces prior config. */
  setEngineConfig(enginesJson: string): number
  /** Starts one recognition session ("voice key down"); params may select func/lang/accent. */
  start(paramsJson?: string): number
  /** Feeds 16 kHz/16-bit/mono PCM; only accepted between `start` and session end. */
  appendAudio(pcm: Buffer, len?: number): number
  /** Ends the session: flushes audio, sends the end frame, waits the grace window for finals. */
  stop(): number
  /** Aborts immediately: drops buffered audio and disconnects; ends via CANCELLED. */
  cancel(): number
  state(): number
  /** Last error text; valid only until this handle's next API call. */
  lastError(): string
  setLogCallback(cb: ((level: number, msg: string) => void) | null): number
  /** First shutdown step: removes all callbacks before `destroy()`. */
  clearCallbacks(): void
  destroy(): void
  on(event: 'state', listener: (state: number) => void): this
  on(event: 'intermediate' | 'final', listener: (text: string) => void): this
  on(event: 'raw', listener: (json: string) => void): this
  on(event: 'error', listener: (code: number, msg: string) => void): this
}

/** Constructs an `AsrTools`. */
export interface AsrToolsConstructor {
  new(optionsJson?: string, libPath?: string): AsrTools
}

/** Module shape exported by `deps/bindings/asr-tools.cjs`. */
export interface AsrToolsModule {
  AsrTools: AsrToolsConstructor
  ATR_STATE: typeof ATR_STATE
  ATR_ERR: Record<string, number>
  ATR_OK: 0
  ATR_LOG: { DEBUG: 0; INFO: 1; WARN: 2; ERROR: 3 }
}

/**
 * Typer input-injection binding. A resident typing thread serves streaming sessions;
 * the stateless primitives inject into whatever window currently holds focus.
 */
export interface Typer extends EventEmitter {
  version(): string
  strerror(rc: number): string
  /** Capability probe; cached process-wide and required before `init()` completes it. */
  probe(): TyperCaps
  capsText(): string
  /** Creates the resident typing-thread context; call once before session use. */
  init(): boolean
  /** Stops the typing thread and releases the context; call before process exit. */
  shutdown(): void
  sessionBegin(mode?: number): number
  feedPartial(utf8: string): number
  feedFinal(utf8: string): number
  sessionEnd(): number
  sessionAbort(): number
  typeText(utf8: string): number
  backspace(count?: number): number
  enter(count?: number): number
  /** Windows VK-code sequence pressed then released in reverse (e.g. [0x11,0x43]=Ctrl+C). */
  keyTap(vks: number[]): number
  keyPress(vks: number[]): number
  keyRelease(vks: number[]): number
  copy(): number
  paste(): number
  pasteText(utf8: string): number
  setLogCallback(cb: ((level: number, msg: string) => void) | null): void
}

/** Constructs a `Typer`. */
export interface TyperConstructor {
  new(libPath?: string): Typer
}

/** Module shape exported by `deps/bindings/typer.cjs`. */
export interface TyperModule {
  Typer: TyperConstructor
  TYPER_MODE: typeof TYPER_MODE
  TYPER_ERR: Record<string, number>
}

/**
 * ScreenTool capture binding: the client library spawns and talks to the Qt
 * helper process; every capture surface (selection, annotation, pins, scroll)
 * lives in that separate process. Events fire on the library's internal
 * thread; the binding already copied the payload before delivery.
 */
export interface ScreenTool extends EventEmitter {
  version(): string
  strerror(rc: number): string
  isConnected(): boolean
  /**
   * Helper executable path (UTF-8); once set, `connectAsync`/`startCapture`
   * auto-spawn the helper when disconnected.
   * @param utf8ExePath absolute path to the helper binary.
   */
  setHelperPath(utf8ExePath: string): number
  /**
   * Asynchronous connect (never blocks the caller): result arrives as a
   * `connected`/`connect_failed` event; an already-connected call re-emits
   * `connected` synchronously.
   * @param timeoutMs connect timeout in milliseconds.
   */
  connectAsync(timeoutMs?: number): number
  /**
   * Trigger one capture (`SCT_ERR.BUSY` while a session runs — ignore repeats).
   * @param trigger source tag such as `"mouse"`.
   */
  startCapture(trigger?: string): number
  /** Query helper state; the answer arrives as a `state_report` event. */
  queryState(): number
  /**
   * Deliver the runtime configuration (needs a live connection): `services`
   * whole-replaces the cloud-service authorization, so every reconnect
   * re-sends the full snapshot — the client caches nothing. The receipt
   * arrives as a `services_changed` event. Omit `services` to keep the
   * current authorization while changing language or theme keys.
   * @param utf8Json complete configuration object, without a top-level `type`.
   */
  setConfig(utf8Json: string): number
  /** Hot-switch the helper theme (`electron` | `electron-dark`). */
  setTheme(themeName: string): number
  /**
   * Helper window/taskbar icon; accepts png/ico paths, and on Windows an .exe
   * path to reuse its embedded icon.
   * @param utf8IconPath icon file or executable path; empty string restores the default.
   */
  setAppIcon(utf8IconPath: string): number
  /**
   * Ask the helper to exit and destroy the handle: `close_now` also closes
   * pins, `keep_detached` leaves them with a free-floating helper.
   * @param pinsPolicy pin disposal policy.
   */
  close(pinsPolicy?: string): void
  on(event: 'event', listener: (json: string, payload: Buffer | null) => void): this
  on(event: 'log', listener: (level: number, msg: string) => void): this
}

/** Constructs a {@link ScreenTool}. */
export interface ScreenToolConstructor {
  new(libPath?: string): ScreenTool
}

/** Module shape exported by `deps/bindings/screentool.cjs`. */
export interface ScreenToolModule {
  ScreenTool: ScreenToolConstructor
  SCT_ERR: typeof SCT_ERR
  SCT_LOG: { DEBUG: 0; INFO: 1; WARN: 2; ERROR: 3 }
}
