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
import type { DesktopLocale } from '../locale.ts'
import { createSelectionDetector } from './detector.ts'
import { createTextSelectionOrchestrator, type TextSelectionGateState } from './orchestrator.ts'
import { openTextSelectionWindows } from './popup-windows.ts'
import { startTextSelectionEventPoll, type TextSelectionPoll } from './event-poll.ts'
import { TEXT_SELECTION_IPC, type TextSelectionAction } from './text-selection-api.ts'
import { loadMacInputApi } from './mac-input-api.ts'
import { openMacToolbar } from './mac-toolbar.ts'
import { openMacResult } from './mac-result.ts'
import { loadWinInputApi, type WinInputApi } from './win-input-api.ts'
import { mapSystemLocale } from './direction.ts'

/** Owner-facing handle the lazy loader returns. */
export interface TextSelectionFeature {
  /** Refresh popup labels without changing the active selection or translation. */
  setLocale(locale: DesktopLocale['id']): void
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
  /** Active client language, independent of the OS translation direction. */
  uiLocale: DesktopLocale['id']
  /** Native symbols; defaults to koffi on Windows. */
  api?: WinInputApi
  /** OS system locale tag used while the native live read is unavailable. */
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
 * Start text selection on Windows or macOS. Input polling requires both
 * an enabled feature and a signed-in user. macOS prepares the hidden result
 * window once when polling starts, without capturing or translating text.
 * @param options - owner seams.
 * @returns the feature handle.
 */
export function startTextSelection(options: TextSelectionStartOptions): TextSelectionFeature {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return { setLocale: () => {}, updateGate: () => {}, voiceSessionStarted: () => {}, stop: () => {} }
  }
  const preloadPath = fileURLToPath(new URL('./preload-text-selection.cjs', import.meta.url))
  // A packaging manifest that drops the preload file leaves popup windows
  // rendering but dead to clicks; name that state at startup instead of
  // failing silently.
  if (!existsSync(preloadPath)) console.warn(`text-selection: preload bridge missing (${preloadPath}); toolbar and result clicks will not dispatch`)
  const popupLocale = (id: DesktopLocale['id']): 'zh-CN' | 'en-US' => id === 'en' ? 'en-US' : id
  const windows = openTextSelectionWindows(popupLocale(options.uiLocale), process.platform === 'darwin' ? {
    createNativeToolbar: labels => openMacToolbar(labels, (action) => { void orchestrator.onAction(action) }),
    createNativeResult: (html, fallback) => openMacResult(html, action => orchestrator.onAction(action), fallback),
  } : {})
  const detector = createSelectionDetector()
  let resolvedApi: WinInputApi | undefined = options.api
  const lazyApi: WinInputApi = {
    isKeyDown: vk => resolvedApi?.isKeyDown(vk) ?? false,
    foregroundClassName: () => resolvedApi?.foregroundClassName() ?? null,
    foregroundWindow: () => resolvedApi?.foregroundWindow?.() ?? null,
    clipboardSequence: () => resolvedApi?.clipboardSequence() ?? 0,
    sendCopyShortcut: () => resolvedApi?.sendCopyShortcut() ?? false,
    systemLocale: () => resolvedApi?.systemLocale() ?? null,
  }
  // The direction rules read the OS locale live per capture: the native
  // reader reflects OS changes without a restart, and the startup fallbacks
  // cover the pre-native window and native read failures.
  const readSystemLocale = (): string => resolvedApi?.systemLocale() ?? options.systemLocale ?? safeSystemLocale()
  const orchestrator = createTextSelectionOrchestrator({
    windows,
    detector,
    api: lazyApi,
    translate: options.translate,
    systemLanguage: () => mapSystemLocale(readSystemLocale()),
  })
  let poll: TextSelectionPoll | undefined
  let stopped = false
  const syncPoll = (): void => {
    const { enabled, signedIn } = orchestrator.gateState()
    if (stopped || !enabled || !signedIn || resolvedApi === undefined) {
      poll?.stop()
      poll = undefined
      return
    }
    if (poll !== undefined) return
    if (process.platform === 'darwin') {
      // Keep page startup off the first click, including when AppKit is unavailable.
      try {
        void windows.result
      } catch {
        // Discard a partially initialized popup and let the first translation retry.
        windows.close()
      }
    }
    poll = startTextSelectionEventPoll(resolvedApi, {
      onClipboardShortcut: () => { orchestrator.onClipboardShortcut() },
      onMouseDown: (x, y, inputMode) => {
        // A left press outside the popups dismisses them (industry-standard
        // for selection popups); the press may also start a new selection,
        // whose capture re-arms and re-places the toolbar.
        orchestrator.onOutsideDown()
        detector.onMouseDown(x, y, inputMode)
      },
      onMouseUp: (x, y, inputMode, targetCurrent) => {
        const decision = detector.onMouseUp(x, y, inputMode, Date.now())
        if (decision.action === 'select') orchestrator.onSelectionUp(x, y, decision.downX, decision.downY, targetCurrent)
      },
      onRightDown: () => {
        detector.reset()
        orchestrator.onOutsideDown()
      },
      onEsc: (overPopup) => { orchestrator.onEsc(overPopup) },
      onEditKey: () => { orchestrator.onEditKey() },
    }, (x, y) => windows.containsPoint(x, y))
  }

  ipcMain.handle(TEXT_SELECTION_IPC.action, (_event, action: TextSelectionAction) => orchestrator.onAction(action) ?? false)

  if (options.api === undefined) {
    const loadNativeApi = process.platform === 'darwin' ? loadMacInputApi : loadWinInputApi
    void loadNativeApi().then((api) => {
      resolvedApi = api
      syncPoll()
    }).catch((error: unknown) => {
      console.warn('text-selection: native symbols unavailable, feature inert', error)
    })
  }

  return {
    setLocale(id): void {
      if (!stopped) windows.setLocale(popupLocale(id))
    },
    updateGate(next: Partial<TextSelectionGateState>): void {
      if (stopped) return
      orchestrator.updateGate(next)
      syncPoll()
    },
    voiceSessionStarted(): void {
      orchestrator.onVoiceSessionStart()
    },
    stop(): void {
      if (stopped) return
      stopped = true
      syncPoll()
      ipcMain.removeHandler(TEXT_SELECTION_IPC.action)
      orchestrator.dispose()
    },
  }
}
