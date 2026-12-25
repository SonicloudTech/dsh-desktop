/**
 * Detect drag selections from individual mouse presses and releases.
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
  /** Discard any pending press. */
  reset(): void
}

/**
 * Only a drag that starts and ends in allowed text contexts triggers capture.
 * @returns the stateful detector.
 */
export function createSelectionDetector(): SelectionDetector {
  let down: { x: number; y: number; at: number } | undefined

  const onMouseDown = (x: number, y: number, inputMode: boolean): void => {
    down = inputMode ? { x, y, at: Date.now() } : undefined
  }

  const onMouseUp = (x: number, y: number, inputMode: boolean, now: number): SelectionDecision => {
    const press = down
    down = undefined
    if (press === undefined || !inputMode) return { action: 'none' }
    const dx = Math.abs(x - press.x)
    const dy = Math.abs(y - press.y)
    const distance = Math.max(dx, dy)
    const heldMs = now - press.at
    const isDrag = distance >= DETECTOR_CONSTANTS.dragClearDistancePx
      || (distance >= DETECTOR_CONSTANTS.dragMinDistancePx && heldMs >= DETECTOR_CONSTANTS.dragMinDurationMs)
    if (!isDrag) return { action: 'none' }
    return { action: 'select', downX: press.x, downY: press.y }
  }

  const reset = (): void => {
    down = undefined
  }

  return { onMouseDown, onMouseUp, reset }
}
