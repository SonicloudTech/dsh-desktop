/**
 * Popup copy for the text-selection toolbar and result window, resolved by
 * the active client language at creation and on each language change.
 * Client-side settings copy lives in the client dictionary.
 * @module desktop/text-selection/locale
 */

import { MAX_TRANSLATE_TEXT_CHARS, type TextSelectionLanguage, type TextSelectionToolbarLabels } from './text-selection-api.ts'

/** Language labels the dropdowns and detected-hints render. */
export const TEXT_SELECTION_LANGUAGE_LABELS: Record<TextSelectionLanguage, Record<'zh-CN' | 'en-US', string>> = {
  zh: { 'zh-CN': '中文', 'en-US': 'Chinese' },
  en: { 'zh-CN': '英语', 'en-US': 'English' },
  ja: { 'zh-CN': '日语', 'en-US': 'Japanese' },
  ko: { 'zh-CN': '韩语', 'en-US': 'Korean' },
  yue: { 'zh-CN': '粤语', 'en-US': 'Cantonese' },
  ru: { 'zh-CN': '俄语', 'en-US': 'Russian' },
  es: { 'zh-CN': '西班牙语', 'en-US': 'Spanish' },
  it: { 'zh-CN': '意大利语', 'en-US': 'Italian' },
  fr: { 'zh-CN': '法语', 'en-US': 'French' },
  de: { 'zh-CN': '德语', 'en-US': 'German' },
  pt: { 'zh-CN': '葡萄牙语', 'en-US': 'Portuguese' },
}

/** Copy the result page renders beyond the raw translation payload. */
export interface TextSelectionCopy {
  toolbar: TextSelectionToolbarLabels
  autoDetect: string
  translating: string
  original: string
  result: string
  copyButton: string
  /** In-place confirmation the copy button shows for 1.5 s. */
  copiedLabel: string
  /** Tooltip of the re-translate control. */
  regenerate: string
  pinOn: string
  pinOff: string
  close: string
  /** Notice with the active character limit when only part of the source fits. */
  truncatedNote: string
  /** Fallback when a failed translation carries an empty message. */
  translateFailed: string
}

/** Resolve the whole copy table for one UI locale. */
export function textSelectionCopy(locale: 'zh-CN' | 'en-US'): TextSelectionCopy {
  if (locale === 'zh-CN') {
    return {
      toolbar: { translate: '翻译', copy: '复制', close: '关闭' },
      autoDetect: '自动检测',
      translating: '翻译中…',
      original: '原文',
      result: '译文',
      copyButton: '复制',
      copiedLabel: '已复制',
      regenerate: '重新翻译',
      pinOn: '钉住窗口',
      pinOff: '取消钉住',
      close: '关闭',
      truncatedNote: `原文已截断，限 ${MAX_TRANSLATE_TEXT_CHARS} 字符`,
      translateFailed: '翻译失败',
    }
  }
  return {
    toolbar: { translate: 'Translate', copy: 'Copy', close: 'Close' },
    autoDetect: 'Auto detect',
    translating: 'Translating…',
    original: 'Original',
    result: 'Translation',
    copyButton: 'Copy',
    copiedLabel: 'Copied',
    regenerate: 'Retranslate',
    pinOn: 'Pin window',
    pinOff: 'Unpin',
    close: 'Close',
    truncatedNote: `Text truncated (${MAX_TRANSLATE_TEXT_CHARS}-character limit)`,
    translateFailed: 'Translation failed',
  }
}
