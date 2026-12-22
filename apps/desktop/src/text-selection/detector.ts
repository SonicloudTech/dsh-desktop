/**
 * Selection-gesture detector: a pure state machine fed by the event poll's
 * mouse edges, deciding whether a mouse-up ends a drag selection or a
 * double-click word selection. Anti-false-positive thresholds follow the
 * reference implementation's shipped constants.
 * @module desktop/text-selection/detector
 */

/** Anti-false-positive thresholds, in pixels and milliseconds. */
export const DETECTOR_CONSTANTS = {
  /** A drag shorter than this (px) does not count as a selection. */
  dragMinDistancePx: 4,
  /** Press-to-release shorter than this plus a small move reads as a click. */
  dragMinDurationMs: 80,
  /** Moves at least this far always count as a drag regardless of duration. */
  dragClearDistancePx: 24,
  /** Double-click window between two clicks. */
  doubleClickMaxMs: 500,
  /** Cooldown after an accepted double-click before the next one counts. */
  doubleClickCooldownMs: 800,
} as const

/** What one mouse-up resolves to. */
export type SelectionDecision =
  | { action: 'none' }
  | { action: 'select'; downX: number; downY: number }

/** The poll feeding edges into the detector. */
export interface SelectionDetector {
  /** Record a left-button press. */
  onMouseDown(x: number, y: number, inputMode: boolean): void
  /** Resolve a left-button release. */
  onMouseUp(x: number, y: number, inputMode: boolean, now: number): SelectionDecision
  /** Forget the press, click history and double-click cooldown together. */
  reset(): void
}

/**
 * Both the press and release must occur in allowed text contexts.
 * A blocked gesture breaks the double-click sequence.
 * @returns the stateful detector.
 */
export function createSelectionDetector(): SelectionDetector {
  let down: { x: number; y: number; inputMode: boolean; at: number } | undefined
  let lastClick: { x: number; y: number; at: number } | undefined
  let cooldownUntil = 0

  const onMouseDown = (x: number, y: number, inputMode: boolean): void => {
    down = { x, y, inputMode, at: Date.now() }
  }

  const onMouseUp = (x: number, y: number, inputMode: boolean, now: number): SelectionDecision => {
    if (down === undefined) return { action: 'none' }
    const press = down
    down = undefined
    if (!press.inputMode || !inputMode) {
      lastClick = undefined
      return { action: 'none' }
    }
    const dx = Math.abs(x - press.x)
    const dy = Math.abs(y - press.y)
    const distance = Math.max(dx, dy)
    const heldMs = now - press.at
    const isDrag = distance >= DETECTOR_CONSTANTS.dragClearDistancePx
      || (distance >= DETECTOR_CONSTANTS.dragMinDistancePx && heldMs >= DETECTOR_CONSTANTS.dragMinDurationMs)
    if (!isDrag) {
      // Click, not drag: the double-click pair resolves the word selection.
      const withinWindow = lastClick !== undefined
        && now - lastClick.at <= DETECTOR_CONSTANTS.doubleClickMaxMs
        && Math.abs(x - lastClick.x) < DETECTOR_CONSTANTS.dragClearDistancePx
        && Math.abs(y - lastClick.y) < DETECTOR_CONSTANTS.dragClearDistancePx
      lastClick = { x, y, at: now }
      if (withinWindow && now >= cooldownUntil) {
        cooldownUntil = now + DETECTOR_CONSTANTS.doubleClickCooldownMs
        return { action: 'select', downX: press.x, downY: press.y }
      }
      return { action: 'none' }
    }
    lastClick = undefined
    return { action: 'select', downX: press.x, downY: press.y }
  }

  const reset = (): void => {
    down = undefined
    lastClick = undefined
    cooldownUntil = 0
  }

  return { onMouseDown, onMouseUp, reset }
}
