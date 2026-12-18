/**
 * Text-selection event poll: a 30ms Windows `GetAsyncKeyState` loop feeding
 * the gesture detector — a hook is unusable here (`GetMessageW` blocks the JS
 * thread; koffi callbacks deadlock), and the key-state probe cost is
 * negligible. The loop runs only while the owner's gate holds; coordinates
 * come from Electron's DIP cursor API, never from the native poll.
 * @module desktop/text-selection/event-poll
 */

import { screen } from 'electron'
import { MAC_TEXT_CONTEXT_BLOCKED_OWNERS } from './mac-input-api.ts'
import { EDITABLE_VK_RANGES, TEXT_CONTEXT_BLOCKED_CLASSES, VK, type WinInputApi } from './win-input-api.ts'

/** Windows blocks window classes; macOS blocks frontmost application names. */
const BLOCKED_CONTEXTS: readonly string[] = process.platform === 'darwin'
  ? MAC_TEXT_CONTEXT_BLOCKED_OWNERS
  : TEXT_CONTEXT_BLOCKED_CLASSES

/** Poll spacing. */
export const POLL_INTERVAL_MS = 30

/** Events the poll reports to the owner. */
export interface TextSelectionPollEvents {
  /** Left press observed in a non-blocked text context. */
  onMouseDown(x: number, y: number, inputMode: boolean): void
  /** Left release; the detector's decision resolves inside the owner. */
  onMouseUp(x: number, y: number, inputMode: boolean): void
  /** Right-button press outside the popup windows. */
  onRightDown(x: number, y: number): void
  /** Escape key pressed; `overPopup` marks the cursor resting on a popup. */
  onEsc(overPopup: boolean): void
  /** Backspace/Delete pressed without modifiers — the selection is being edited. */
  onModifyKey(): void
  /** A printable key pressed without modifiers — the selection is being replaced. */
  onEditKey(): void
}

/** The running poll's stop handle. */
export interface TextSelectionPoll {
  stop(): void
}

/**
 * Start the key-state poll; idempotent per caller (each start must pair with
 * one stop). The gate is re-checked per tick, so a mid-run sign-out or voice
 * session start stops the events within one interval.
 * @param api - native symbols.
 * @param events - owner callbacks.
 * @param gate - returns false to suspend reporting (the timer keeps ticking
 * until the owner stops the poll; a suspended tick still updates edge
 * bookkeeping so no stale edge fires when the gate reopens).
 * @param popupHit - whether a point falls inside the popup windows.
 * @returns the stop handle.
 */
export function startTextSelectionEventPoll(
  api: WinInputApi,
  events: TextSelectionPollEvents,
  gate: () => boolean,
  popupHit: (x: number, y: number) => boolean,
): TextSelectionPoll {
  let stopped = false
  let timer: ReturnType<typeof setInterval> | undefined
  let leftDown = false
  let rightDown = false
  let escDown = false
  let backDown = false
  let deleteDown = false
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
      const modifierHeld = api.isKeyDown(VK.control) || api.isKeyDown(VK.menu)
        || api.isKeyDown(VK.lwin) || api.isKeyDown(VK.rwin)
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
      rightDown = right
      escDown = esc
      backDown = back
      deleteDown = deleteKey
      if (!leftDownEdge && !leftUpEdge && !rightDownEdge && !escEdge && !modifyEdge && !editKeyDown) return
      if (!gate()) return
      const point = screen.getCursorScreenPoint()
      const className = api.foregroundClassName()
      const inputMode = className === null || !BLOCKED_CONTEXTS.includes(className)
      if (leftDownEdge && !popupHit(point.x, point.y)) {
        events.onMouseDown(point.x, point.y, inputMode)
      }
      if (leftUpEdge) events.onMouseUp(point.x, point.y, inputMode)
      if (rightDownEdge && !popupHit(point.x, point.y)) events.onRightDown(point.x, point.y)
      if (escEdge) events.onEsc(popupHit(point.x, point.y))
      if (modifyEdge) events.onModifyKey()
      if (editKeyDown) events.onEditKey()
    } catch {
      // One failed tick skips silently; the next tick retries the symbols.
    }
  }

  timer = setInterval(tick, POLL_INTERVAL_MS)
  return {
    stop(): void {
      stopped = true
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
    },
  }
}
