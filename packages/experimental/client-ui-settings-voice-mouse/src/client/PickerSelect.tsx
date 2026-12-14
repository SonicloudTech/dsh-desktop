/**
 * PickerSelect: the device-settings form's dropdown. The closed control is a
 * pill button naming the current option; opening portals one MenuSurface list
 * under it with a trailing check mark on the selected option — the native
 * `select` popup cannot be styled that way on Windows. Anchoring, outside
 * dismissal, and menu material come from the shared primitives; ↑/↓ walk the
 * rows, Enter settles the focused row, Escape and outside clicks return to
 * the trigger.
 * @module client-ui-settings-voice-mouse/PickerSelect
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, MenuSurface,
  useAnchoredPosition, useDismissOnOutsidePointer,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from './VoiceMouse.module.css'

/** One selectable row. */
export interface PickerOption {
  /** Row value reported through {@link PickerSelectProps.onChange}. */
  readonly value: string
  /** Visible row and trigger copy. */
  readonly label: string
  /** Rows the form state rules out (a language the other pair end holds). */
  readonly disabled?: boolean
}

/** The dropdown's owner-facing contract. */
export interface PickerSelectProps {
  /** Accessible name naming the whole control. */
  readonly label: string
  /** Rows in list order. */
  readonly options: readonly PickerOption[]
  /** Current value; a value no row carries still shows on the trigger. */
  readonly value: string
  /** Report one settled choice. */
  readonly onChange: (value: string) => void
  /** Disable the control (read-only form). */
  readonly disabled?: boolean
}

/**
 * Render the dropdown.
 * @param props - the rows, the current value, and the change sink.
 * @returns the trigger and, while open, the portaled option list.
 */
export function PickerSelect({ label, options, value, onChange, disabled = false }: PickerSelectProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const id = useId()
  useDismissOnOutsidePointer(rootRef, open, setOpen, listRef)
  const position = useAnchoredPosition({ open, anchorRef: triggerRef, panelRef: listRef, gap: 4, margin: 8 })
  const rows = () => [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not([disabled])') ?? [])]
  const selectedLabel = options.find(option => option.value === value)?.label ?? value

  useEffect(() => {
    if (!open) return
    // Opening lands the keyboard on the value in use, so ↑/↓ start walking
    // from it; a list without one starts on its first selectable row.
    const all = rows()
    ;(all.find(row => row.getAttribute('aria-checked') === 'true') ?? all[0])?.focus()
  }, [open])

  const closeToTrigger = (): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      closeToTrigger()
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    const all = rows()
    if (all.length === 0) return
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      all[event.key === 'Home' ? 0 : all.length - 1]!.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const at = all.findIndex(row => row === document.activeElement)
    const next = at === -1
      ? (event.key === 'ArrowDown' ? 0 : all.length - 1)
      : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length
    all[next]!.focus()
  }

  return (
    <div ref={rootRef} className={css.picker} onKeyDown={onKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node
          && rootRef.current?.contains(next) !== true
          && listRef.current?.contains(next) !== true) setOpen(false)
      }}>
      <button
        ref={triggerRef}
        type="button"
        className={css.pickerTrigger}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        title={selectedLabel}
        disabled={disabled}
        onClick={() => { if (open) { closeToTrigger() } else { setOpen(true) } }}>
        <span className={css.pickerValue}>{selectedLabel}</span>
        <IconChevronDownOutlineRegular className={clsx(css.pickerChevron, open && css.pickerChevronOpen)} />
      </button>
      {open && createPortal(
        <MenuSurface
          ref={listRef}
          id={`${id}-list`}
          role="menu"
          aria-label={label}
          className={css.pickerMenu}
          style={position ?? { visibility: 'hidden', left: 0, top: 0 }}>
          {/* The inner viewport owns the scrolling: the surface itself must
              stay unscrolled so its absolute material background keeps
              covering the whole box instead of scrolling away with the rows. */}
          <div className={clsx(css.pickerList, 'scrollable')}>
            {options.map(option => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={option.value === value}
                tabIndex={-1}
                disabled={option.disabled}
                className={css.pickerOption}
                onClick={() => {
                  setOpen(false)
                  triggerRef.current?.focus()
                  onChange(option.value)
                }}>
                <span className={css.pickerOptionLabel}>{option.label}</span>
                <span className={css.pickerCheck}>
                  {option.value === value ? <IconCheckOutlineRegular /> : null}
                </span>
              </button>
            ))}
          </div>
        </MenuSurface>,
        document.body,
      )}
    </div>
  )
}
