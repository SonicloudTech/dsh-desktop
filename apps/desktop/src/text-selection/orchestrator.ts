/**
 * Text-selection orchestrator: owns the capture→toolbar→translate→result
 * flow, the hide rules, and the direction state between the event poll, the
 * popup pages, and the host projection. Everything testable arrives as
 * injected seams; Electron surfaces (clipboard) default to the real ones.
 * @module desktop/text-selection/orchestrator
 */

import { clipboard } from 'electron'
import type { SelectionDetector } from './detector.ts'
import { resolveTextSelectionDirection } from './direction.ts'
import { captureSelectedText } from './capture.ts'
import { textSelectionCopy } from './text-selection-locale.ts'
import { isTextSelectionLanguage, type TextSelectionAction, type TextSelectionDirection, type TextSelectionLanguage, type TextSelectionResultCommand } from './text-selection-api.ts'
import type { WinInputApi } from './win-input-api.ts'
import type { TextSelectionWindows } from './popup-windows.ts'

/** Live gate state the owner pushes from the host projection. */
export interface TextSelectionGateState {
  /** Master switch from settings. */
  enabled: boolean
  /** Login session present. */
  signedIn: boolean
  /** Whether a selection translates immediately, skipping the toolbar. */
  autoTranslate: boolean
  /** Pinned direction mode + pair from settings. */
  mode: 'auto' | 'pinned'
  pinnedFrom: string
  translationTo: string
}

/** Seams the orchestrator reads. */
export interface OrchestratorDeps {
  windows: TextSelectionWindows
  detector: SelectionDetector
  api: Pick<WinInputApi, 'clipboardSequence' | 'sendCopyShortcut' | 'foregroundClassName'>
  /** Host translate RPC. */
  translate: (text: string, from: string, to: string) => Promise<string>
  /** Persist one settings patch (pinned-direction changes from the pills). */
  savePrefs: (patch: Record<string, unknown>) => Promise<void>
  /** Mapped OS system language. */
  systemLanguage: TextSelectionLanguage | null
  /** UI locale for the popup copy. */
  locale: 'zh-CN' | 'en-US'
  /** Clipboard write; defaults to Electron's. */
  writeText?: (text: string) => void
  /** Capture delay after the selection gesture; tests shrink it. */
  captureDelayMs?: number
  /** Clipboard-wait sleep seam; tests resolve instantly. */
  captureWait?: (ms: number) => Promise<void>
}

/**
 * Create the orchestrator. The owner wires the poll events and page actions
 * to the returned handlers; the orchestrator itself owns no timers beyond
 * the capture delay.
 */
export function createTextSelectionOrchestrator(deps: OrchestratorDeps): {
  gateState(): TextSelectionGateState
  updateGate(next: Partial<TextSelectionGateState>): void
  onSelectionUp(x: number, y: number, downX: number, downY: number): void
  onOutsideDown(): void
  /** `overPopup` marks the cursor resting on a popup when Escape was hit. */
  onEsc(overPopup?: boolean): void
  onEditKey(): void
  onVoiceSessionStart(): void
  onAction(action: TextSelectionAction): void
  dispose(): void
} {
  const writeText = deps.writeText ?? ((text: string): void => { void clipboard.writeText(text) })
  const captureDelayMs = deps.captureDelayMs ?? 150
  const copy = textSelectionCopy(deps.locale)
  let gate: TextSelectionGateState = { enabled: false, signedIn: false, autoTranslate: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '' }
  let pending: { text: string; x: number; y: number; downY: number } | undefined
  let resultContent = ''
  let fromOverride: TextSelectionLanguage | 'auto' | undefined
  let toOverride: TextSelectionLanguage | undefined
  let generation = 0
  let captureTimer: ReturnType<typeof setTimeout> | undefined
  let lastCommand: TextSelectionResultCommand | undefined
  /** Window pin, display-local: set by the popup button, cleared on every
   * full dismissal so the next display starts unpinned. */
  let pinned = false

  const directionFor = (text: string): TextSelectionDirection => {
    const pinnedTo = isTextSelectionLanguage(gate.translationTo) ? gate.translationTo : undefined
    const pinnedFrom = isTextSelectionLanguage(gate.pinnedFrom) ? gate.pinnedFrom : undefined
    const resolved = resolveTextSelectionDirection({
      text,
      systemLanguage: deps.systemLanguage,
      ...pinnedFrom === undefined ? {} : { pinnedFrom },
      ...pinnedTo === undefined ? {} : { pinnedTo },
    })
    return { from: fromOverride ?? resolved.from, to: toOverride ?? resolved.to, detected: resolved.detected }
  }

  const pushResult = (command: TextSelectionResultCommand): void => {
    lastCommand = command
    deps.windows.sendResultCommand(command)
  }

  /** One full dismissal ends the display: the window pin dies with it. */
  const dismissAll = (): void => {
    pinned = false
    clearPending()
    deps.windows.hideAll()
  }

  const runTranslate = (): void => {
    if (pending === undefined) return
    // Short selections get a compact window; long ones get the full height.
    const height = pending.text.length <= 60 ? 300 : 400
    const belowY = Math.max(pending.y, pending.downY)
    const aboveY = Math.min(pending.y, pending.downY)
    const myGeneration = ++generation
    const original = pending.text
    const direction = directionFor(original)
    const from = direction.from
    const to = direction.to
    resultContent = ''
    deps.windows.showResult(pending.x, belowY + 8, aboveY - 42 - 8, height)
    const translating: TextSelectionResultCommand = {
      type: 'show-result',
      original,
      content: copy.translating,
      pinned,
      from,
      to,
      detected: direction.detected,
    }
    pushResult(translating)
    deps.windows.hideToolbar()
    void deps.translate(original, from, to)
      .then((text) => {
        if (myGeneration !== generation) return
        resultContent = text
        pushResult({ type: 'done', original, content: text, pinned, from, to, detected: direction.detected })
      })
      .catch((error) => {
        if (myGeneration !== generation) return
        resultContent = original
        const note = error instanceof Error ? error.message : String(error)
        // The red bar states a reason by contract; an upstream error with an
        // empty message must not render an empty bar.
        pushResult({ type: 'done', original, content: original, errorNote: note === '' ? copy.translateFailed : note, pinned, from, to, detected: direction.detected })
      })
  }

  const clearPending = (): void => {
    if (captureTimer !== undefined) {
      clearTimeout(captureTimer)
      captureTimer = undefined
    }
    generation += 1
    pending = undefined
    fromOverride = undefined
    toOverride = undefined
  }

  return {
    gateState(): TextSelectionGateState { return { ...gate } },
    updateGate(next: Partial<TextSelectionGateState>): void {
      gate = { ...gate, ...next }
      if (!gate.enabled) dismissAll()
    },
    onSelectionUp(x: number, y: number, downX: number, downY: number): void {
      if (!gate.enabled || !gate.signedIn) return
      clearPending()
      captureTimer = setTimeout(() => {
        captureTimer = undefined
        void captureSelectedText({ api: deps.api, ...deps.captureWait === undefined ? {} : { wait: deps.captureWait } })
          .then((text) => {
            if (text === null) return
            pending = { text, x, y, downY }
            void downX
            if (gate.autoTranslate) {
              // Skip the toolbar entirely: straight to the result window.
              runTranslate()
              return
            }
            // Park the toolbar just above the selection, centered on the release;
            // the window flips below when the top edge leaves the work area.
            deps.windows.showToolbar(x, Math.min(y, downY) - 4, Math.max(y, downY) + 8)
          })
          .catch(() => { /* capture failures read as "nothing selected" */ })
      }, captureDelayMs)
    },
    onOutsideDown(): void {
      if (pending === undefined && !deps.windows.anyVisible()) return
      // A pinned reading surface survives outside presses with its pending
      // selection; unpinned popups are transient and yield entirely.
      if (pinned) {
        deps.windows.hideToolbar()
        return
      }
      dismissAll()
    },
    onEsc(overPopup = true): void {
      if (pending === undefined && !deps.windows.anyVisible()) return
      if (pinned && !overPopup) {
        // The window is unfocusable, so the cursor resting on a popup is the
        // aimed-at-us signal; an Esc pressed elsewhere must not kill a
        // pinned window — the close button stays its explicit closer.
        deps.windows.hideToolbar()
        return
      }
      dismissAll()
    },
    onEditKey(): void {
      if (!deps.windows.anyVisible()) return
      if (pinned) {
        deps.windows.hideToolbar()
        return
      }
      dismissAll()
    },
    onVoiceSessionStart(): void {
      if (!deps.windows.anyVisible() && pending === undefined) return
      if (pinned) {
        deps.windows.hideToolbar()
        return
      }
      dismissAll()
    },
    onAction(action: TextSelectionAction): void {
      switch (action.type) {
        case 'translate-click':
        case 'regenerate':
          runTranslate()
          return
        case 'copy-click':
          if (pending !== undefined) writeText(pending.text)
          dismissAll()
          return
        case 'copy-content': writeText(resultContent === '' ? pending?.text ?? '' : resultContent); return
        case 'copy-original':
          if (pending !== undefined) writeText(pending.text)
          return
        case 'toolbar-close':
          // Close this gesture only: the toolbar and its pending capture go;
          // a pinned result window is untouched.
          clearPending()
          deps.windows.hideToolbar()
          return
        case 'close': dismissAll(); return
        case 'pin-toggle': {
          // Display-local window pin: no settings write — the durable
          // direction pair stays owned by the settings surface.
          pinned = action.pinned
          if (!pinned) deps.windows.resetResultAnchor()
          // Immediate feedback: the pin flips on the resent command instead
          // of waiting for the next translation.
          if (lastCommand !== undefined) pushResult({ ...lastCommand, pinned })
          return
        }
        case 'target-change':
          toOverride = action.to
          if (gate.mode === 'pinned') void deps.savePrefs({ textSelectionTranslationTo: action.to }).catch(() => { /* override still applies this session */ })
          runTranslate()
          return
        case 'from-change':
          fromOverride = action.from
          if (gate.mode === 'pinned') void deps.savePrefs({ textSelectionPinnedFrom: action.from }).catch(() => { /* override still applies this session */ })
          runTranslate()
          return
      }
    },
    dispose(): void {
      clearPending()
      deps.windows.close()
    },
  }
}
