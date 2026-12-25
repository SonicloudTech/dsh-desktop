/**
 * Text-selection event poll: a 30ms Windows `GetAsyncKeyState` loop feeding
 * the gesture detector — a hook is unusable here (`GetMessageW` blocks the JS
 * thread; koffi callbacks deadlock), and the key-state probe cost is
 * negligible. The loop runs only while the owner's gate holds; coordinates
 * come from Electron's DIP cursor API, never from the native poll.
 * @module desktop/text-selection/event-poll
 */

import { screen } from 'electron'
import { allowsSelectionRelease, allowsTextSelection } from './text-context.ts'
import { EDITABLE_VK_RANGES, VK, type SelectionPointer, type WinInputApi } from './win-input-api.ts'

/** Poll spacing. */
export const POLL_INTERVAL_MS = 30

/** Events the poll reports to the owner. */
export interface TextSelectionPollEvents {
  /** Left press outside a popup, including in an excluded application. */
  onMouseDown(x: number, y: number, inputMode: boolean): void
  /** Left release; the detector's decision resolves inside the owner. */
  onMouseUp(x: number, y: number, inputMode: boolean, targetCurrent?: () => boolean): void
  /** Right-button press outside the popup windows. */
  onRightDown(x: number, y: number): void
  /** Escape key pressed; `overPopup` marks the cursor resting on a popup. */
  onEsc(overPopup: boolean): void
  /** Backspace, Delete, or an unmodified typing key was pressed. */
  onEditKey(): void
  /** Cancel pending reads without consuming the user's copy, cut or paste. */
  onClipboardShortcut(): void
}

/** The running poll's stop handle. */
export interface TextSelectionPoll {
  stop(): void
}

/**
 * Sample held buttons and keys before reporting new edges. The owner stops
 * the timer when the feature is disabled or the user signs out.
 * @param api - native symbols.
 * @param events - owner callbacks.
 * @param popupHit - whether a point falls inside the popup windows.
 * @returns the stop handle.
 */
export function startTextSelectionEventPoll(
  api: WinInputApi,
  events: TextSelectionPollEvents,
  popupHit: (x: number, y: number) => boolean,
): TextSelectionPoll {
  let stopped = false
  let initialized = false
  let timer: ReturnType<typeof setInterval> | undefined
  let leftDown = false
  let textPress: SelectionPointer | undefined
  let rightDown = false
  let escDown = false
  let backDown = false
  let deleteDown = false
  let clipboardDown = false
  const editableDown = new Map<number, boolean>()
  const clearEditable = (): void => { editableDown.clear() }

  const tick = (): void => {
    if (stopped) return
    try {
      const left = api.isKeyDown(VK.lbutton)
      const right = api.isKeyDown(VK.rbutton)
      const esc = api.isKeyDown(VK.escape)
      const back = api.isKeyDown(VK.back)
      const deleteKey = api.isKeyDown(VK.delete)
      const control = api.isKeyDown(VK.control)
      const systemKey = api.isKeyDown(VK.lwin) || api.isKeyDown(VK.rwin)
      const modifierHeld = control || api.isKeyDown(VK.menu) || systemKey
      const shortcut = (process.platform === 'darwin' ? systemKey : control)
        && (api.isKeyDown(0x43) || api.isKeyDown(0x58) || api.isKeyDown(0x56)
          || (process.platform === 'win32' && api.isKeyDown(0x2d)))
      const shortcutEdge = shortcut && !clipboardDown
      clipboardDown = shortcut
      let editKeyDown = false
      if (!modifierHeld) {
        for (const { from, to } of EDITABLE_VK_RANGES) {
          for (let vk = from; vk <= to; vk += 1) {
            const down = api.isKeyDown(vk)
            if (down && editableDown.get(vk) !== true) editKeyDown = true
            editableDown.set(vk, down)
          }
        }
      } else {
        clearEditable()
      }
      const leftDownEdge = left && !leftDown
      const leftUpEdge = !left && leftDown
      const rightDownEdge = right && !rightDown
      const escEdge = esc && !escDown
      const modifyEdge = (back && !backDown) || (deleteKey && !deleteDown)
      leftDown = left
      if (leftDownEdge || shortcut) textPress = undefined
      rightDown = right
      escDown = esc
      backDown = back
      deleteDown = deleteKey
      if (!initialized) {
        initialized = true
        return
      }
      if (shortcutEdge) events.onClipboardShortcut()
      if (shortcut || (!leftDownEdge && !leftUpEdge && !rightDownEdge && !escEdge && !modifyEdge && !editKeyDown)) return
      const point = screen.getCursorScreenPoint()
      const foreground = leftDownEdge || leftUpEdge ? api.foregroundClassName() : null
      const pointer = foreground ? api.selectionPointer?.(foreground, point, leftDownEdge) : null
      if (leftDownEdge && !popupHit(point.x, point.y)) {
        const inputMode = allowsTextSelection(foreground, pointer)
        if (inputMode && pointer) textPress = pointer
        events.onMouseDown(point.x, point.y, inputMode)
      }
      if (leftUpEdge) {
        const inputMode = allowsSelectionRelease(foreground, pointer, textPress)
        textPress = undefined
        events.onMouseUp(point.x, point.y, inputMode, pointer?.isCurrent)
      }
      if (rightDownEdge && !popupHit(point.x, point.y)) events.onRightDown(point.x, point.y)
      if (escEdge) events.onEsc(popupHit(point.x, point.y))
      if (modifyEdge || editKeyDown) events.onEditKey()
    } catch {
      // One failed tick skips silently; the next tick retries the symbols.
    }
  }

  tick()
  timer = setInterval(tick, POLL_INTERVAL_MS)
  return {
    stop(): void {
      stopped = true
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
    },
  }
}
