/**
 * Selection capture: inject the copy shortcut, wait for the target app's
 * asynchronous clipboard write, then read the text — observing the clipboard
 * without restoring it (the sequence guard only verifies the write we
 * triggered arrived; anything else that wrote wins and we read whatever it
 * left, then the user's original content is not overwritten by us).
 * @module desktop/text-selection/capture
 */

import { clipboard } from 'electron'
import { MAX_TRANSLATE_TEXT_CHARS } from './text-selection-api.ts'
import type { WinInputApi } from './win-input-api.ts'
/** Budget for the target app to write the selection after the injected copy. */
const CLIPBOARD_WRITE_WAIT_MS = 500
/** Poll spacing while waiting for the sequence number to move. */
const CLIPBOARD_POLL_MS = 20

/** Seams the capture reads; Electron-shaped by default. */
export interface CaptureDeps {
  /** Native symbols; koffi on Windows in production. */
  api: Pick<WinInputApi, 'clipboardSequence' | 'sendCopyShortcut'>
  /** Clipboard text read; defaults to Electron's (Promise-shaped in Electron 44). */
  readText?: () => Promise<string>
  /** Clock and sleep seams for tests. */
  wait?: (ms: number) => Promise<void>
}

/**
 * Capture the current selection through one injected copy shortcut. The
 * sequence baseline is read before the injection — reading it after would
 * already include the copy's own write and the wait would never see a move.
 * @param deps - native symbols and optional seams.
 * @returns the trimmed selection capped at
 * {@link MAX_TRANSLATE_TEXT_CHARS}, or `null` when the injection failed, the
 * write never arrived, or the result reads as blank (full-width spaces and
 * zero-widths included).
 */
export async function captureSelectedText(deps: CaptureDeps): Promise<string | null> {
  const readText = deps.readText ?? ((): Promise<string> => clipboard.readText())
  const wait = deps.wait ?? ((ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const before = deps.api.clipboardSequence()
  if (!deps.api.sendCopyShortcut()) return null
  const deadline = Date.now() + CLIPBOARD_WRITE_WAIT_MS
  let sequence = before
  while (sequence === before && Date.now() < deadline) {
    await wait(CLIPBOARD_POLL_MS)
    sequence = deps.api.clipboardSequence()
  }
  if (sequence === before) return null
  const text = await readText()
  const trimmed = text.replace(/^[\s\u3000\u200b\ufeff]+|[\s\u3000\u200b\ufeff]+$/g, '')
  if (trimmed === '') return null
  return trimmed.length > MAX_TRANSLATE_TEXT_CHARS ? trimmed.slice(0, MAX_TRANSLATE_TEXT_CHARS) : trimmed
}
