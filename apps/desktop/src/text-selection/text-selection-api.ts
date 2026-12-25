/**
 * Shared constants and payload shapes for the global text-selection popup:
 * the main process pushes validated commands to the toolbar and result pages
 * independently of locale updates, and the pages send actions back through the
 * preload bridge. The shapes mirror the host-side projection without
 * importing the experimental package (apps stay package-pure).
 * @module desktop/text-selection-api
 */

/** A translation language the direction engine and wire protocol know. */
export type TextSelectionLanguage = 'zh' | 'en' | 'ja' | 'ko' | 'yue' | 'ru' | 'es' | 'it' | 'fr' | 'de' | 'pt'

/** UTF-16 length limit applied before sending a selection to the translator. */
export const MAX_TRANSLATE_TEXT_CHARS = 1000

/**
 * Every language value the popup offers. The values are the provider doc's
 * language codes — the same set the voice-translation pair uses
 * (`LANGUAGE_OPTIONS` in client-ui-settings-voice-mouse). This list is the
 * canonical source for the direction engine and the popup copy; keep the
 * three in step when adding a language.
 */
export const TEXT_SELECTION_LANGUAGES: readonly TextSelectionLanguage[] = [
  'zh', 'en', 'ja', 'ko', 'yue', 'ru', 'es', 'it', 'fr', 'de', 'pt',
]

/** Whether a raw settings value names a known language. */
export function isTextSelectionLanguage(value: string): value is TextSelectionLanguage {
  return (TEXT_SELECTION_LANGUAGES as readonly string[]).includes(value)
}

/** One translation direction decision for a captured selection. */
export interface TextSelectionDirection {
  /** Wire `from` — `auto` lets the provider detect the script. */
  from: TextSelectionLanguage | 'auto'
  /** Wire `to` — always a concrete language. */
  to: TextSelectionLanguage
  /** Locally detected language; `null` when the script cannot pin one down. */
  detected: TextSelectionLanguage | null
}

/** What the result page renders. */
export type TextSelectionResultMode = 'translate' | 'copy'

/** The selected text and whether capture omitted part of it. */
export interface CapturedSelection {
  /** Trimmed and length-limited text used for copying and translation. */
  original: string
  /** True only when the trimmed selection exceeded the limit. */
  truncated: boolean
}

/** One result-window state push; the page holds no state of its own. */
export interface TextSelectionResultCommand extends CapturedSelection {
  /** Command discriminator. */
  type: 'show-result' | 'done'
  /** Copy requests echo the visible revision so delayed clicks cannot copy a newer result. */
  revision: number
  /** Actual translation language, retained on refresh. Null disables copying placeholders and errors. */
  contentLanguage: TextSelectionLanguage | null
  /** Translation or original text. The page supplies its own pending placeholder. */
  content: string
  /** Provider message, or an empty string to use the localized failure message. */
  errorNote?: string
  /** Whether the result window is pinned (📌) for this display. */
  pinned: boolean
  /** Effective source (`auto` allowed). */
  from: TextSelectionLanguage | 'auto'
  /** Effective target. */
  to: TextSelectionLanguage
  /** Locally detected language for display; `null` leaves the source pill on
   * the plain auto-detect label. */
  detected: TextSelectionLanguage | null
}

/** Every action the toolbar or result page can dispatch to the owner. */
export type TextSelectionAction =
  | { type: 'translate-click' | 'copy-click' | 'toolbar-close'; selectionId: number }
  | { type: 'close' }
  | { type: 'pin-toggle'; /** Desired pinned state. */ pinned: boolean }
  | { type: 'target-change'; to: TextSelectionLanguage }
  | { type: 'from-change'; from: TextSelectionLanguage | 'auto' }
  | { type: 'copy-content'; revision: number }
  | { type: 'copy-original'; revision: number }
  | { type: 'regenerate' }

/** IPC channels between the popup windows' owner and the shared preload. */
export const TEXT_SELECTION_IPC = {
  /** Client language and labels for the page, independent of selection revisions. */
  locale: 'dsh-text-selection:locale',
  /** The toolbar echoes the gesture it displayed. */
  toolbarSelection: 'dsh-text-selection:toolbar-selection',
  /** Main → result page: one result command. */
  resultCommand: 'dsh-text-selection:result-command',
  /** Page → main: one user action. */
  action: 'dsh-text-selection:action',
} as const

/** Copy and language labels the result page renders with. */
export interface TextSelectionResultLabels {
  autoDetect: string
  translating: string
  translateFailed: string
  original: string
  result: string
  copyButton: string
  /** In-place confirmation the copy button shows for 1.5 s. */
  copiedLabel: string
  /** Tooltip of the re-translate control. */
  regenerate: string
  /** Tooltip of the window pin while unpinned. */
  pinOn: string
  /** Tooltip of the window pin while pinned. */
  pinOff: string
  close: string
  truncatedNote: string
  languages: Record<string, string>
}

/** The contextBridge surface both popup pages receive. */
export interface TextSelectionPageApi {
  /**
   * Subscribe to owner commands on one wire channel; returns an
   * unsubscribe function. The baked pages pass the exported channel
   * constant interpolated at build time.
   */
  onCommand: (channel: string, listener: (payload: unknown) => void) => () => void
  /** Resolves true only when the requested clipboard write succeeds. */
  sendAction: (action: TextSelectionAction) => Promise<boolean>
}

/** Copy the toolbar page receives before it can render labels. */
export interface TextSelectionToolbarLabels {
  translate: string
  copy: string
  /** Tooltip of the close icon dismissing this toolbar. */
  close: string
}
