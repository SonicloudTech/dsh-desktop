/**
 * Shared constants and frame shape for the word-conversion window: the main
 * process pushes one frame per word-progress phase and the page owns no
 * strings — every label arrives localized in the frame, keeping the copy
 * locale-owned in the main process. Page actions travel back as one-word
 * commands.
 * @module desktop/word-window-api
 */

/** One word-conversion frame the mini window renders. */
export interface WordWindowFrame {
  /** Task phase; `converting` pulses, `done` carries the actions, `failed` explains. */
  phase: 'converting' | 'done' | 'failed'
  /** Headline, localized by the main process. */
  title: string
  /** Status or outcome line, localized by the main process. */
  detail: string
  /** Whether the action buttons render (the `done` phase only). */
  actions: boolean
  /** `Open` button label, localized. */
  openLabel: string
  /** `Show in folder` button label, localized. */
  folderLabel: string
  /** Dismiss button label, localized. */
  dismissLabel: string
}

/** IPC channels between the word window's owner, its preload, and the page. */
export const WORD_WINDOW_IPC = {
  /** Main → page: one word-conversion frame. */
  frame: 'dsh-word-window:frame',
  /** Page → main: open the converted document. */
  open: 'dsh-word-window:open',
  /** Page → main: reveal the converted document in its folder. */
  folder: 'dsh-word-window:folder',
  /** Page → main: dismiss the window. */
  dismiss: 'dsh-word-window:dismiss',
} as const

/** The contextBridge surface the word window page receives. */
export interface WordWindowApi {
  /** Subscribe to word-conversion frames; returns an unsubscribe function. */
  onFrame: (listener: (frame: WordWindowFrame) => void) => () => void
  /** Open the converted document with the OS handler. */
  open: () => void
  /** Reveal the converted document in its folder. */
  folder: () => void
  /** Dismiss the window. */
  dismiss: () => void
}
