/**
 * Text-selection feature entry: wires the poll, detector, capture, popup
 * windows, and orchestrator for the desktop main process. Ships on Windows
 * and macOS (2026-12-17 dual-platform requirement); other platforms start
 * as a no-op. The owner (main.ts) lazily imports this after the main window
 * is ready, pushes gate state from the welcome probe, and stops it on quit.
 * @module desktop/text-selection
 */

import { app, ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createSelectionDetector } from './detector.ts'
import { createTextSelectionOrchestrator, type TextSelectionGateState } from './orchestrator.ts'
import { openTextSelectionWindows } from './popup-windows.ts'
import { startTextSelectionEventPoll, type TextSelectionPoll } from './event-poll.ts'
import { TEXT_SELECTION_IPC, type TextSelectionAction } from './text-selection-api.ts'
import { loadMacInputApi } from './mac-input-api.ts'
import { loadWinInputApi, type WinInputApi } from './win-input-api.ts'
import { mapSystemLocale } from './direction.ts'
import type { TextSelectionLanguage } from './text-selection-api.ts'

/** Owner-facing handle the lazy loader returns. */
export interface TextSelectionFeature {
  /** Push the live gate state read from the welcome probe. */
  updateGate(next: Partial<TextSelectionGateState>): void
  /** Notify a voice-session start so the popups yield. */
  voiceSessionStarted(): void
  /** Stop the poll and destroy the windows (quit path). */
  stop(): void
}

/** Seams the feature reads; production resolves Electron and koffi. */
export interface TextSelectionStartOptions {
  /** Host translate RPC (welcome backend). */
  translate: (text: string, from: string, to: string) => Promise<string>
  /** Settings patch write (welcome backend). */
  savePrefs: (patch: Record<string, unknown>) => Promise<void>
  /** Electron app locale tag ('zh-CN' | 'en-US' style). */
  uiLocale: string
  /** Native symbols; defaults to koffi on Windows. */
  api?: WinInputApi
  /** OS system locale tag for the direction rules; defaults to `app.getSystemLocale`. */
  systemLocale?: string
}

/** Read the OS system locale without throwing during early app startup. */
function safeSystemLocale(): string {
  try {
    return app.getSystemLocale()
  } catch {
    return ''
  }
}

/**
 * Start the text-selection feature. Non-win32 platforms return a stopped
 * handle — the settings surface reads `supported` from the host projection
 * and stays hidden.
 * @param options - owner seams.
 * @returns the feature handle.
 */
export function startTextSelection(options: TextSelectionStartOptions): TextSelectionFeature {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return { updateGate: () => {}, voiceSessionStarted: () => {}, stop: () => {} }
  }
  const preloadPath = fileURLToPath(new URL('./preload-text-selection.cjs', import.meta.url))
  // A packaging manifest that drops the preload file leaves popup windows
  // rendering but dead to clicks; name that state at startup instead of
  // failing silently.
  if (!existsSync(preloadPath)) console.warn(`text-selection: preload bridge missing (${preloadPath}); toolbar and result clicks will not dispatch`)
  const locale: 'zh-CN' | 'en-US' = options.uiLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
  const systemLanguage: TextSelectionLanguage | null = mapSystemLocale(options.systemLocale ?? safeSystemLocale())
  const windows = openTextSelectionWindows(locale)
  const detector = createSelectionDetector()
  let resolvedApi: WinInputApi | undefined = options.api
  const lazyApi: WinInputApi = {
    isKeyDown: vk => resolvedApi?.isKeyDown(vk) ?? false,
    foregroundClassName: () => resolvedApi?.foregroundClassName() ?? null,
    clipboardSequence: () => resolvedApi?.clipboardSequence() ?? 0,
    sendCopyShortcut: () => resolvedApi?.sendCopyShortcut() ?? false,
  }
  const orchestrator = createTextSelectionOrchestrator({
    windows,
    detector,
    api: lazyApi,
    translate: options.translate,
    savePrefs: options.savePrefs,
    systemLanguage,
    locale,
  })
  let poll: TextSelectionPoll | undefined
  let gateState: TextSelectionGateState = { enabled: false, signedIn: false, autoTranslate: false, mode: 'auto', pinnedFrom: 'auto', translationTo: '' }
  const pollGate = (): boolean => gateState.enabled && gateState.signedIn

  const start = (api: WinInputApi): void => {
    if (poll !== undefined) return
    poll = startTextSelectionEventPoll(api, {
      onMouseDown: (x, y, inputMode) => {
        // A left press outside the popups dismisses them (industry-standard
        // for selection popups); the press may also start a new selection,
        // whose capture re-arms and re-places the toolbar.
        orchestrator.onOutsideDown()
        detector.onMouseDown(x, y, inputMode)
      },
      onMouseUp: (x, y, inputMode) => {
        const decision = detector.onMouseUp(x, y, inputMode, Date.now())
        if (decision.action === 'select') orchestrator.onSelectionUp(x, y, decision.downX, decision.downY)
      },
      onRightDown: () => { orchestrator.onOutsideDown() },
      onEsc: (overPopup) => { orchestrator.onEsc(overPopup) },
      onModifyKey: () => { orchestrator.onEditKey() },
      onEditKey: () => { orchestrator.onEditKey() },
    }, pollGate, (x, y) => windows.containsPoint(x, y))
  }

  const actionListener = (_event: unknown, action: TextSelectionAction): void => {
    orchestrator.onAction(action)
  }
  ipcMain.on(TEXT_SELECTION_IPC.action, actionListener)

  if (options.api !== undefined) {
    start(options.api)
  } else {
    const loadNativeApi = process.platform === 'darwin' ? loadMacInputApi : loadWinInputApi
    void loadNativeApi().then((api) => {
      resolvedApi = api
      start(api)
    }).catch((error) => {
      console.warn('text-selection: native symbols unavailable, feature inert', error)
    })
  }

  return {
    updateGate(next: Partial<TextSelectionGateState>): void {
      gateState = { ...gateState, ...next }
      orchestrator.updateGate(next)
    },
    voiceSessionStarted(): void {
      orchestrator.onVoiceSessionStart()
    },
    stop(): void {
      poll?.stop()
      poll = undefined
      ipcMain.removeListener(TEXT_SELECTION_IPC.action, actionListener)
      orchestrator.dispose()
      windows.close()
    },
  }
}
