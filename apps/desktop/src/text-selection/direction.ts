/**
 * Translation-direction resolution for text selection: a pure decision over
 * the captured text, the OS language, and the user's pinned direction.
 * @module desktop/text-selection/direction
 */

import type { TextSelectionDirection, TextSelectionLanguage } from './text-selection-api.ts'

/** Inputs the direction decision reads. */
export interface TextSelectionDirectionInput {
  /** The captured selection. */
  text: string
  /** Mapped OS UI language (`app.getSystemLocale` mapped); `null` when unknown. */
  systemLanguage: TextSelectionLanguage | null
  /** Pinned source (📌), `auto` allowed; `undefined` when nothing is pinned. */
  pinnedFrom?: TextSelectionLanguage | 'auto'
  /** Pinned target (📌); `undefined` when nothing is pinned. */
  pinnedTo?: TextSelectionLanguage
}

/** Script class the local detector can tell apart. */
type ScriptClass = 'zh' | 'latin' | 'other'

/**
 * Classify a selection's dominant script. Latin covers every language whose
 * letters cannot be told apart locally (en/fr/de/…); `other` covers scripts
 * the direction rules treat as non-Chinese text (kana, hangul, cyrillic,
 * arabic…). Any kana or hangul wins outright — Chinese never contains them,
 * while Japanese mixes kanji with kana and a kanji count alone would misread
 * it. Empty text reads as `latin` so the auto rules still produce a
 * direction.
 */
function detectScript(text: string): ScriptClass {
  let zh = 0
  let other = 0
  let kanaOrHangul = false
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 0x3040 && code <= 0x30ff) { kanaOrHangul = true; other += 1 }
    else if (code >= 0xac00 && code <= 0xd7af) { kanaOrHangul = true; other += 1 }
    else if (code >= 0x4e00 && code <= 0x9fff) zh += 1
    else if (code >= 0x0400 && code <= 0x04ff) other += 1
    else if (code >= 0x0600 && code <= 0x06ff) other += 1
  }
  if (kanaOrHangul) return 'other'
  if (zh > 0 && zh >= other) return 'zh'
  if (other > 0) return 'other'
  return 'latin'
}

/** Map one system-locale tag onto the language space; `null` when unmappable. */
export function mapSystemLocale(locale: string): TextSelectionLanguage | null {
  const tag = locale.toLowerCase().split(/[-_]/)[0]
  switch (tag) {
    case 'zh': return 'zh'
    case 'en': return 'en'
    case 'ja': return 'ja'
    case 'ko': return 'ko'
    case 'ru': return 'ru'
    case 'es': return 'es'
    case 'it': return 'it'
    case 'fr': return 'fr'
    case 'de': return 'de'
    case 'pt': return 'pt'
    default: return null
  }
}

/**
 * Resolve the direction for one selection.
 *
 * Priority: a pinned direction (📌) is the user's explicit choice —
 * `from === to` is allowed there and surfaces the provider's same-language
 * error in the result window. Otherwise the auto rule reads: Chinese text
 * translates into the system language (Chinese system: into English);
 * non-Chinese text translates into the system language (`from: auto`, the
 * provider pins the exact language). A non-Chinese system with text the
 * provider detects as that same language yields the same-language error —
 * an honest "nothing to translate" for a pair local detection cannot refute.
 * @param input - text, system language, and the pinned pair.
 * @returns the direction with `from` as `auto` whenever local detection
 * cannot pin the exact language.
 */
export function resolveTextSelectionDirection(input: TextSelectionDirectionInput): TextSelectionDirection {
  const script = detectScript(input.text)
  const detected: TextSelectionLanguage | null = script === 'zh' ? 'zh' : null
  const from: TextSelectionLanguage | 'auto' = detected ?? 'auto'
  if (input.pinnedTo !== undefined) {
    const pinnedFrom = input.pinnedFrom ?? 'auto'
    return { from: pinnedFrom === 'auto' ? from : pinnedFrom, to: input.pinnedTo, detected }
  }
  const system = input.systemLanguage
  if (system === null) return { from, to: script === 'zh' ? 'en' : 'zh', detected }
  if (script === 'zh') {
    return system === 'zh' ? { from, to: 'en', detected } : { from, to: system, detected }
  }
  return { from, to: system, detected }
}
