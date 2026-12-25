/**
 * Shared constants and frame shape for the voice-bubble overlay: the main
 * process pushes validated voiceMouse `state` projections to the bubble page
 * independently of UI language. The shape mirrors the host-side `VoiceMouseVoice`
 * without importing the experimental package (apps stay package-pure).
 * @module desktop/voice-bubble-api
 */

import type { DesktopLocale } from './locale.ts'
import type { MacAccessibilityNotice } from './mac-accessibility-prompt.ts'

/** Bubble-only copy, separate from recognized text and provider messages. */
export interface VoiceBubbleLocale {
  id: DesktopLocale['id']
  labels: Record<MacAccessibilityNotice | 'listening' | 'translation' | 'chat' | 'permissionDenied' | 'failed', string>
}

/** One voice-session projection the bubble page renders. */
export interface VoiceBubbleFrame {
  /** Session phase; `idle` never reaches the page. */
  phase: 'connecting' | 'listening' | 'finished' | 'error'
  /**
   * Per-press counter from the host voice state. A press whose session fails
   * inside one poll gap lands on a frame byte-identical to the previous
   * press's; the counter keeps presses distinct so the polling loop's dedup
   * re-delivers every one of them.
   */
  seq: number
  /** Which key function the session runs. */
  mode: 'typing' | 'translation'
  /** Latest interim recognition hypothesis. */
  interim: string
  /** Accumulated finals — typing: recognized text; translation: translated text. */
  finalText: string
  /** Accumulated source finals; empty in typing mode. */
  sourceText: string
  /** Bubble parking spot. */
  position: 'bottom-right' | 'bottom-center'
  /** The press could not type: macOS denies the app the Accessibility trust. */
  permissionDenied: boolean
  /** Verbatim notice from the host. */
  notice?: string
  /** Localized macOS permission transition. */
  noticeKey?: MacAccessibilityNotice
  /**
   * How long the notice holds: `brief` confirms an instant transition
   * (permission effective); `window` spans a long one (host restart's mouse
   * reconnect). Absent keeps the long window — the historical default.
   */
  noticeHold?: 'brief' | 'window'
}

/** IPC channels between the bubble window's owner and its preload. */
export const VOICE_BUBBLE_IPC = {
  /** Main → page: active language and prompts. */
  locale: 'dsh-voice-bubble:locale',
  /** Main → page: one voice-session frame. */
  frame: 'dsh-voice-bubble:frame',
} as const

/** The contextBridge surface the bubble page receives. */
export interface VoiceBubbleApi {
  /** Subscribe to prompt changes without restarting the current frame's hold. */
  onLocale: (listener: (locale: VoiceBubbleLocale) => void) => () => void
  /** Subscribe to voice-session frames; returns an unsubscribe function. */
  onFrame: (listener: (frame: VoiceBubbleFrame) => void) => () => void
}
