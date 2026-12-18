/**
 * React-free client voice-mouse state: the device table and provisioning
 * statuses fed by `voiceMouse.watch` frames. Pure data plus subscriptions —
 * transport wiring stays in the client service, UI stays in slot components.
 * @module @deepseek-ai/dsh-experimental-api-voice-mouse/client/model
 */

import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { VoiceMouseAiIntent, VoiceMouseDevice, VoiceMouseStatus, VoiceMouseTextSelectionValue } from '../types.ts'

/** Immutable client voice-mouse state. */
export interface VoiceMouseSnapshot {
  /** Latest whole-set device rows; empty before the first frame. */
  readonly devices: readonly VoiceMouseDevice[]
  /** Latest provisioning outcome per half. */
  readonly provisioning: readonly VoiceMouseStatus[]
  /** DPI values the deployment gear map knows, ascending. */
  readonly dpiOptions: readonly number[]
  /** Latest AI-key voice intent; absent before the first one this run. */
  readonly aiIntent?: VoiceMouseAiIntent
  /** Terminal stream failure; absent while the stream is live or unsettled. */
  readonly error?: string
  /** Live text-selection (划词) state; the default reads unsupported before the first frame. */
  readonly textSelection: VoiceMouseTextSelectionValue
  /** Whether macOS Screen Recording is granted to the capture helper; darwin-only projection, absent elsewhere and before the first frame. */
  readonly screenRecordingPermitted?: boolean
}

/** Bare observable source for the client voice-mouse snapshot. */
export interface VoiceMouseSource {
  /** Read the identity-stable current snapshot. */
  getSnapshot(): VoiceMouseSnapshot
  /**
   * Subscribe to snapshot changes.
   * @param listener - invalidation callback.
   * @returns unsubscribe function.
   */
  subscribe(listener: () => void): () => void
}

/** Owns the device rows and provisioning statuses behind the snapshot. */
export class ClientVoiceMouseModel implements VoiceMouseSource {
  private devices: readonly VoiceMouseDevice[] = []
  private provisioning: readonly VoiceMouseStatus[] = []
  private dpiOptions: readonly number[] = []
  private aiIntent: VoiceMouseAiIntent | undefined
  private error: string | undefined
  private screenRecordingPermitted: boolean | undefined
  private textSelection: VoiceMouseTextSelectionValue = { supported: false, enabled: false, signedIn: false, autoTranslate: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '' }
  private readonly listeners = new Set<() => void>()
  private snapshotCache: VoiceMouseSnapshot = { devices: [], provisioning: [], dpiOptions: [], textSelection: { supported: false, enabled: false, signedIn: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '', autoTranslate: false } }
  private snapshotDirty = false

  getSnapshot(): VoiceMouseSnapshot {
    if (this.snapshotDirty) {
      this.snapshotCache = {
        devices: this.devices,
        provisioning: this.provisioning,
        dpiOptions: this.dpiOptions,
        ...this.aiIntent === undefined ? {} : { aiIntent: this.aiIntent },
        ...this.error === undefined ? {} : { error: this.error },
        ...this.screenRecordingPermitted === undefined ? {} : { screenRecordingPermitted: this.screenRecordingPermitted },
        textSelection: this.textSelection,
      }
      this.snapshotDirty = false
    }
    return this.snapshotCache
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Replace the whole set from one watch frame.
   * @param frame - whole-state frame payload without the stream tag.
   */
  replaced(frame: {
    devices: readonly VoiceMouseDevice[]
    provisioning: readonly VoiceMouseStatus[]
    dpiOptions: readonly number[]
    aiIntent?: VoiceMouseAiIntent
    textSelection: VoiceMouseTextSelectionValue
    screenRecordingPermitted?: boolean
  }): void {
    this.devices = frame.devices
    this.provisioning = frame.provisioning
    this.dpiOptions = frame.dpiOptions
    this.aiIntent = frame.aiIntent
    this.textSelection = frame.textSelection
    this.screenRecordingPermitted = frame.screenRecordingPermitted
    this.error = undefined
    this.invalidate()
  }

  /**
   * Record a terminal stream failure.
   * @param message - terminal failure detail; rows clear alongside it.
   */
  failed(message: string): void {
    this.error = message
    this.devices = []
    this.provisioning = []
    this.dpiOptions = []
    this.aiIntent = undefined
    this.invalidate()
  }

  private invalidate(): void {
    this.snapshotDirty = true
    notifySubscribers(this.listeners, 'voice-mouse.client.snapshot')
  }
}
