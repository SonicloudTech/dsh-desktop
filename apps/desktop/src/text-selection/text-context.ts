import { MAC_TEXT_CONTEXT_BLOCKED_OWNERS } from './mac-input-api.ts'
import { TEXT_CONTEXT_BLOCKED_CLASSES, type SelectionPointer } from './win-input-api.ts'

const blocked = process.platform === 'darwin' ? MAC_TEXT_CONTEXT_BLOCKED_OWNERS : TEXT_CONTEXT_BLOCKED_CLASSES

/**
 * Check the foreground and any control that requires a text cursor.
 * @param name - Windows class or macOS bundle identifier or fallback name.
 * @param pointer - Optional control and cursor sampled at a gesture edge.
 * @returns Whether this context permits a synthetic copy.
 */
export function allowsTextSelection(name: string | null, pointer?: SelectionPointer | null): boolean {
  if (name !== null && blocked.includes(name)) return false
  if (!pointer) return true
  if (!pointer.control) return false
  // WeChat renders messages and images in the same control. WPS also uses
  // the grid for in-cell editing, but has a separate formula editor.
  return pointer.textCursor || (pointer.app === 'wps' && pointer.control === 'EXCEL<')
}

/**
 * WeChat and Mac WPS can change cursor past the last character. A release
 * in another window cannot complete the original text gesture.
 * @param name - Foreground class or application at release.
 * @param pointer - Control under the release point.
 * @param press - Accepted pointer at the start of this drag, if restricted.
 * @returns Whether the release still belongs to an eligible drag.
 */
export function allowsSelectionRelease(
  name: string | null, pointer: SelectionPointer | null | undefined, press: SelectionPointer | undefined,
): boolean {
  if (press?.app === 'wechat' || pointer?.app === 'wechat' || (process.platform === 'darwin' && (press || pointer))) {
    return !!press && !!pointer?.control && pointer.app === press.app
      && pointer.rootWindow === press.rootWindow && allowsTextSelection(name)
  }
  return allowsTextSelection(name, pointer)
}
