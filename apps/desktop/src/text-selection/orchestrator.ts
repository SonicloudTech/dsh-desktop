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
import {
  isTextSelectionLanguage, type TextSelectionAction, type TextSelectionDirection,
  type TextSelectionLanguage, type TextSelectionResultCommand,
} from './text-selection-api.ts'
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
  /** Mapped OS system language, read live at each direction resolution. */
  systemLanguage: () => TextSelectionLanguage | null
  /** UI locale for the popup copy. */
  locale: 'zh-CN' | 'en-US'
  /** Clipboard write; defaults to Electron's. */
  writeText?: (text: string) => void | Promise<void>
  /** Capture delay after the selection gesture; tests shrink it. */
  captureDelayMs?: number
  /** Clipboard-wait sleep seam; tests resolve instantly. */
  captureWait?: (ms: number) => Promise<void>
}

/**
 * Create the orchestrator. The owner wires the poll events and page actions
 * to the returned handlers. Disabling selection or signing out invalidates
 * pending captures and responses and destroys both cached popup pages.
 * @param deps - desktop services, gesture detector and translation provider.
 * @returns handlers for settings, gestures, popup actions and shutdown.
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
  /** Accepted copy actions report whether the clipboard write completed. */
  onAction(action: TextSelectionAction): void | Promise<boolean>
  dispose(): void
} {
  const writeText = deps.writeText ?? ((text: string) => clipboard.writeText(text))
  const captureDelayMs = deps.captureDelayMs ?? 150
  const copy = textSelectionCopy(deps.locale)
  let gate: TextSelectionGateState = { enabled: false, signedIn: false, autoTranslate: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '' }
  let toolbar: { text: string; x: number; y: number; downY: number } | undefined
  let captureGeneration = 0
  let captureTimer: ReturnType<typeof setTimeout> | undefined
  // A pinned result can outlive multiple toolbar selections and their captures.
  let result: TextSelectionResultCommand | undefined
  let revision = 0
  const isActive = (): boolean => gate.enabled && gate.signedIn

  const directionFor = (text: string): TextSelectionDirection => {
    const pinning = gate.mode === 'pinned'
    const pinnedTo = pinning && isTextSelectionLanguage(gate.translationTo) ? gate.translationTo : undefined
    const pinnedFrom = pinning && isTextSelectionLanguage(gate.pinnedFrom) ? gate.pinnedFrom : undefined
    return resolveTextSelectionDirection({
      text,
      systemLanguage: deps.systemLanguage(),
      ...pinnedFrom === undefined ? {} : { pinnedFrom },
      ...pinnedTo === undefined ? {} : { pinnedTo },
    })
  }

  const pushResult = (command: TextSelectionResultCommand): void => {
    result = command
    deps.windows.sendResultCommand(command)
  }

  const runTranslate = async (
    original: string, direction: TextSelectionDirection, previous?: TextSelectionResultCommand,
  ): Promise<void> => {
    const request = ++revision
    const { from, to, detected } = direction
    const retained = previous?.contentLanguage === null ? undefined : previous
    pushResult({
      type: 'show-result', revision: request, original, from, to, detected, pinned: result?.pinned ?? false,
      content: retained?.content ?? copy.translating, contentLanguage: retained?.contentLanguage ?? null,
    })
    let content: string
    try {
      content = await deps.translate(original, from, to)
      if (content.trim() === '') throw new Error(copy.translateFailed)
    } catch (error) {
      if (result?.revision !== request) return
      const note = error instanceof Error ? error.message : String(error)
      pushResult({
        ...result, type: 'done', revision: ++revision, content: retained?.content ?? original, errorNote: note || copy.translateFailed,
      })
      return
    }
    if (result?.revision !== request) return
    pushResult({ ...result, type: 'done', revision: ++revision, content, contentLanguage: to })
  }

  const translateSelection = (): void => {
    if (toolbar === undefined) return
    const { text, x, y, downY } = toolbar
    toolbar = undefined
    deps.windows.hideToolbar()
    deps.windows.showResult(x, Math.max(y, downY) + 8, Math.min(y, downY) - 50, text.length <= 60 ? 300 : 400)
    void runTranslate(text, directionFor(text))
  }

  const refresh = (change: Partial<Pick<TextSelectionDirection, 'from' | 'to'>>): void => {
    if (result === undefined) return
    const { original, from, to, detected } = result
    void runTranslate(original, { from, to, detected, ...change }, result)
  }

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await writeText(text)
      return true
    } catch (_clipboardBusy) {
      return false
    }
  }

  const cancelCapture = (): void => {
    if (captureTimer !== undefined) {
      clearTimeout(captureTimer)
      captureTimer = undefined
    }
    captureGeneration += 1
    toolbar = undefined
  }

  const dismiss = (includePinned = false): void => {
    const hadPopup = toolbar !== undefined || result !== undefined
    cancelCapture()
    if (!hadPopup) return
    if (result?.pinned && !includePinned) {
      deps.windows.hideToolbar()
      return
    }
    result = undefined
    deps.windows.hideAll()
  }

  const interrupt = (includePinned = false): void => {
    deps.detector.reset()
    dismiss(includePinned)
  }

  const resetSelection = (): void => {
    cancelCapture()
    deps.detector.reset()
    result = undefined
    deps.windows.close()
  }

  return {
    gateState(): TextSelectionGateState { return { ...gate } },
    updateGate(next: Partial<TextSelectionGateState>): void {
      const wasActive = isActive()
      gate = { ...gate, ...next }
      if (wasActive && !isActive()) resetSelection()
    },
    onSelectionUp(x: number, y: number, _downX: number, downY: number): void {
      if (!isActive()) return
      if (toolbar !== undefined || result?.pinned === false) dismiss()
      else cancelCapture()
      const gesture = captureGeneration
      const isCurrent = (): boolean => gesture === captureGeneration && isActive()
      const gestureForeground = deps.api.foregroundClassName()
      captureTimer = setTimeout(() => {
        captureTimer = undefined
        if (!isCurrent()) return
        void captureSelectedText({
          api: deps.api, gestureForeground, isCurrent,
          ...deps.captureWait === undefined ? {} : { wait: deps.captureWait },
        })
          .then((text) => {
            if (text === null || !isCurrent()) return
            toolbar = { text, x, y, downY }
            if (gate.autoTranslate) translateSelection()
            else deps.windows.showToolbar(x, Math.min(y, downY) - 4, Math.max(y, downY) + 8)
          })
          .catch(() => { /* capture failures read as "nothing selected" */ })
      }, captureDelayMs)
    },
    onOutsideDown: () => { dismiss() },
    onEsc: (overPopup = true) => { interrupt(overPopup) },
    onEditKey: () => { interrupt() },
    onVoiceSessionStart: () => { interrupt() },
    onAction(action: TextSelectionAction): void | Promise<boolean> {
      if (!isActive()) return
      switch (action.type) {
        case 'translate-click': translateSelection(); return
        case 'regenerate': refresh({}); return
        case 'copy-click': {
          if (toolbar === undefined) return
          const { text } = toolbar
          dismiss()
          return copyText(text)
        }
        case 'copy-content':
        case 'copy-original':
          if (result === undefined || action.revision !== result.revision) return
          if (action.type === 'copy-original') return copyText(result.original)
          if (result.contentLanguage !== null) return copyText(result.content)
          return
        case 'toolbar-close':
          cancelCapture()
          deps.windows.hideToolbar()
          return
        case 'close': interrupt(true); return
        case 'pin-toggle':
          if (result === undefined) return
          if (!action.pinned) deps.windows.resetResultAnchor()
          pushResult({ ...result, pinned: action.pinned })
          return
        case 'target-change': refresh({ to: action.to }); return
        case 'from-change': refresh({ from: action.from }); return
      }
    },
    dispose(): void {
      gate.enabled = false
      resetSelection()
    },
  }
}
