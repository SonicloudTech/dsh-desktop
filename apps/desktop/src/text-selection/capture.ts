/**
 * Selection capture: back up the user's clipboard, inject the copy shortcut,
 * wait for the target app's asynchronous clipboard write, read the selection
 * text, then attempt to restore the backup. Sequence changes can reveal
 * competing writes but cannot identify the writer. Electron exposes generic
 * clipboard entries and a plain-text fallback. Windows restores opt out
 * of clipboard history in the same write. Neither backup covers file lists
 * (CF_HDROP or pasteboard file promises).
 * @module desktop/text-selection/capture
 */

import { clipboard, ClipboardItem } from 'electron'
import { MAX_TRANSLATE_TEXT_CHARS, type CapturedSelection } from './text-selection-api.ts'
import { allowsTextSelection } from './text-context.ts'
import type { WinInputApi } from './win-input-api.ts'
/** Budget for the target app to write the selection after the injected copy. */
const CLIPBOARD_WRITE_WAIT_MS = 500
/** Poll spacing while waiting for the sequence number to move. */
const CLIPBOARD_POLL_MS = 20
/** Windows reads this registered format as a DWORD for the entire clipboard write. */
const WINDOWS_HISTORY_FORMAT = 'electron application/osclipboard;format="CanIncludeInClipboardHistory"'

/** Payload of one backed-up MIME type: text, bytes, or a bookmark record. */
export type ClipboardPayload = string | Blob | { title: string; url: string }

/** One backed-up clipboard entry: MIME type to payload. */
export type ClipboardBackupEntry = Record<string, ClipboardPayload>

/** Seams the capture reads; Electron-shaped by default. */
export interface CaptureDeps {
  /** Native symbols; koffi on Windows in production. */
  api: Pick<WinInputApi, 'clipboardSequence' | 'sendCopyShortcut' | 'foregroundClassName'>
  /** The original release point must still belong to the selected control. */
  targetCurrent?: () => boolean
  /** Foreground class read when the selection gesture ended; a non-null reading that differs at injection time aborts the capture. */
  gestureForeground?: string | null
  /** A superseded gesture must not start a copy. An injected copy still needs cleanup. */
  isCurrent?: () => boolean
  /** A user's clipboard shortcut takes priority over both injection and restoration. */
  interrupted?: () => boolean
  /** Clipboard text read; defaults to Electron's (Promise-shaped in Electron 44). */
  readText?: () => Promise<string>
  /** Generic clipboard read for the backup; defaults to Electron's `read()`. */
  readClipboard?: () => Promise<ClipboardBackupEntry[]>
  /** Generic clipboard write for the restore; defaults to Electron's `write()`. */
  writeClipboard?: (entries: ClipboardBackupEntry[]) => void | Promise<void>
  /** Image-presence probe; defaults to Electron's `has('image/png')`. */
  clipboardHasImage?: () => boolean | Promise<boolean>
  /** Clipboard text write for the fallback restore; defaults to Electron's. */
  writeText?: (text: string) => void | Promise<void>
  /** Clock and sleep seams for tests. */
  wait?: (ms: number) => Promise<void>
}

/**
 * Both reads must belong to the same clipboard revision.
 */
interface ClipboardBackup {
  entries: ClipboardBackupEntry[]
  text: string
  sequence: number
}

/**
 * Serialized capture tail: the previous run's restore through the next run's
 * backup. Without the lock, a capture starting inside another's wait window
 * backs up the other's mid-flight selection text and later restores it as if
 * it were the user's content.
 */
let captureQueue: Promise<void> = Promise.resolve()

/**
 * Capture the current selection through one injected copy shortcut. The
 * next capture waits for the previous restore to settle, including on failure.
 * @param deps - native symbols and optional seams.
 * @returns The capped text and truncation flag, or `null` for stale gestures, unstable
 * clipboard reads, failed copies, foreground changes or blank selections.
 */
export function captureSelectedText(deps: CaptureDeps): Promise<CapturedSelection | null> {
  const run = captureQueue.then(() => runCapture(deps))
  captureQueue = run.then((): void => undefined, (): void => undefined)
  return run
}

/** One serialized capture: backup → baseline → inject → wait → read → restore. */
async function runCapture(deps: CaptureDeps): Promise<CapturedSelection | null> {
  if (!allowsTextSelection(deps.gestureForeground ?? null)) return null
  const readText = deps.readText ?? ((): Promise<string> => clipboard.readText())
  const readClipboard = deps.readClipboard ?? readAllClipboardEntries
  const writeClipboard = deps.writeClipboard ?? restoreClipboardEntries
  const hasImage = deps.clipboardHasImage ?? ((): Promise<boolean> => clipboard.has('image/png'))
  const writeText = deps.writeText ?? ((text: string) => process.platform === 'win32'
    ? writeClipboard([{ 'text/plain': text }])
    : clipboard.writeText(text))
  const wait = deps.wait ?? ((ms: number): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  // Reading a delayed-render format can itself advance the sequence. Allow
  // one fresh snapshot, then leave a continually changing clipboard alone.
  let backup: ClipboardBackup | undefined
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (deps.isCurrent?.() === false || deps.interrupted?.()) return null
    const sequence = deps.api.clipboardSequence()
    const entries = await readClipboard()
    const text = await readText()
    if (deps.api.clipboardSequence() === sequence) {
      backup = { entries, text, sequence }
      break
    }
  }
  if (backup === undefined || deps.isCurrent?.() === false) return null
  const before = backup.sequence
  // The poll's text-context gate ran at gesture time; re-check at injection
  // time so a foreground change during the capture delay (a file dialog
  // closing, the double-clicked app opening) cannot aim the copy at an
  // unrelated window's stale selection. A null reading on either side leaves
  // the change unverifiable rather than blocking the capture.
  const foregroundNow = deps.api.foregroundClassName()
  if (!allowsTextSelection(foregroundNow) || deps.targetCurrent?.() === false) return null
  if (deps.gestureForeground !== undefined && deps.gestureForeground !== null
    && foregroundNow !== null && foregroundNow !== deps.gestureForeground) return null
  if (deps.interrupted?.() || !deps.api.sendCopyShortcut()) return null
  const deadline = Date.now() + CLIPBOARD_WRITE_WAIT_MS
  let sequence = before
  while (sequence === before && Date.now() < deadline) {
    await wait(CLIPBOARD_POLL_MS)
    if (deps.interrupted?.()) return null
    sequence = deps.api.clipboardSequence()
  }
  if (sequence === before) return null
  const text = await readText()
  // A competing copy can change both the text to translate and what is safe
  // to restore. Check again after the asynchronous image probe.
  if (deps.interrupted?.() || deps.api.clipboardSequence() !== sequence) return null
  const image = await hasImage()
  if (deps.interrupted?.() || deps.api.clipboardSequence() !== sequence) return null
  if (!image) {
    try {
      if (backup.entries.length > 0) await writeClipboard(backup.entries)
      else if (backup.text !== '' && backup.text !== text) await writeText(backup.text)
    } catch (_clipboardWriteRejected) {
      // Restore is best-effort: a busy clipboard keeps the selection text.
    }
  }
  if (deps.isCurrent?.() === false || deps.interrupted?.()) return null
  const trimmed = text.replace(/^[\s\u3000\u200b\ufeff]+|[\s\u3000\u200b\ufeff]+$/g, '')
  if (trimmed === '') return null
  if (trimmed.length <= MAX_TRANSLATE_TEXT_CHARS) return { original: trimmed, truncated: false }
  // A high surrogate at the cut would leave half a character in the request.
  const last = trimmed.charCodeAt(MAX_TRANSLATE_TEXT_CHARS - 1)
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_TRANSLATE_TEXT_CHARS - 1 : MAX_TRANSLATE_TEXT_CHARS
  return { original: trimmed.slice(0, end), truncated: true }
}

/** Publish the backup and the Windows history preference in a single write. */
function restoreClipboardEntries(entries: ClipboardBackupEntry[]): Promise<void> {
  return clipboard.write(entries.map((entry, index) => {
    if (process.platform !== 'win32') return new ClipboardItem(entry)
    // Registered format names are case-insensitive. Override a backed-up opt-in.
    const existing = Object.keys(entry).find(key => key.toLowerCase() === WINDOWS_HISTORY_FORMAT.toLowerCase())
    if (index !== 0 && !existing) return new ClipboardItem(entry)
    return new ClipboardItem({ ...entry, [existing ?? WINDOWS_HISTORY_FORMAT]: new Blob([new Uint8Array(4)]) })
  }))
}

/**
 * Materialize Electron's generic clipboard read into plain entries. An
 * unreadable type fails the whole read to an empty list — a partial backup
 * must not restore a degraded clipboard, and the text fallback remains.
 * @returns the entries, or an empty list when none are exposed or readable.
 */
async function readAllClipboardEntries(): Promise<ClipboardBackupEntry[]> {
  try {
    const items = await clipboard.read()
    const entries: ClipboardBackupEntry[] = []
    for (const item of items) {
      const entry: ClipboardBackupEntry = {}
      for (const type of item.types) {
        entry[type] = await item.getType(type)
      }
      if (Object.keys(entry).length > 0) entries.push(entry)
    }
    return entries
  } catch (_clipboardReadFailed) {
    return []
  }
}
