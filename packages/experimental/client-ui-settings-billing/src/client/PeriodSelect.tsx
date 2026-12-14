/** Time-dimension picker over the prototype's composite trigger, quick-range column, and range calendar. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BillingKey } from './locales.ts'
import css from './Billing.module.css'

/** One selectable time window; `custom` carries its picked day range. */
export interface PeriodRange {
  readonly kind: 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'custom'
  /** First custom day, `YYYY-MM-DD`; undefined outside `custom`. */
  readonly from?: string
  /** Last custom day, `YYYY-MM-DD`; undefined outside `custom`. */
  readonly to?: string
}

/** Copy keys for the seven quick ranges, in the prototype's column order. */
const QUICK: readonly { kind: PeriodRange['kind']; key: BillingKey }[] = [
  { kind: 'today', key: 'periodToday' },
  { kind: 'yesterday', key: 'periodYesterday' },
  { kind: 'last7', key: 'period7' },
  { kind: 'last30', key: 'period30' },
  { kind: 'thisMonth', key: 'periodThisMonth' },
  { kind: 'lastMonth', key: 'periodLastMonth' },
  { kind: 'custom', key: 'periodCustom' },
]

const DAY_MS = 86_400_000

/**
 * Days in one window, anchoring relative windows on `now` and month windows on
 * the calendar month `now` sits in.
 * @param range - the picked window.
 * @param now - epoch milliseconds the relative windows anchor to.
 * @returns whole days the stats and trend cover, minimum 1.
 */
export function windowDays(range: PeriodRange, now: number): number {
  const date = new Date(now)
  const startOfMonth = Date.UTC(date.getFullYear(), date.getMonth(), 1)
  const startOfLastMonth = Date.UTC(date.getFullYear(), date.getMonth() - 1, 1)
  switch (range.kind) {
    case 'today': return 1
    case 'yesterday': return 1
    case 'last7': return 7
    case 'last30': return 30
    case 'thisMonth': return date.getDate()
    case 'lastMonth': return Math.round((startOfMonth - startOfLastMonth) / DAY_MS)
    case 'custom': {
      if (range.from === undefined || range.to === undefined) return 30
      return Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / DAY_MS) + 1)
    }
  }
}


/**
 * Inclusive day bounds of one window, built from LOCAL calendar days: the
 * backend reads these dates as UTC+8 days, and toISOString (UTC) would skew
 * "today" on machines outside that zone.
 * @param range - the picked window.
 * @param now - epoch milliseconds the window anchors to.
 * @returns the start and end days, YYYY-MM-DD.
 */
export function rangeToDays(range: PeriodRange, now: number): { start: string; end: string } {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const dayString = (date: Date): string => `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const today = new Date(now)
  const shift = (days: number): Date => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
  switch (range.kind) {
    case 'today': return { start: dayString(today), end: dayString(today) }
    case 'yesterday': { const y = shift(-1); return { start: dayString(y), end: dayString(y) } }
    case 'last7': return { start: dayString(shift(-6)), end: dayString(today) }
    case 'last30': return { start: dayString(shift(-29)), end: dayString(today) }
    case 'thisMonth': {
      const first = new Date(today.getFullYear(), today.getMonth(), 1)
      return { start: dayString(first), end: dayString(today) }
    }
    case 'lastMonth': {
      const first = new Date(today.getFullYear(), today.getMonth() - 1, 1)
      const last = new Date(today.getFullYear(), today.getMonth(), 0)
      return { start: dayString(first), end: dayString(last) }
    }
    case 'custom': {
      const from = range.from ?? dayString(today)
      const to = range.to ?? dayString(today)
      return from <= to ? { start: from, end: to } : { start: to, end: from }
    }
  }
}

/** Props of the period picker. */
export interface PeriodSelectProps {
  /** Localized copy. */
  t: (key: BillingKey) => string
  /** The picked window. */
  value: PeriodRange
  /** Called with the newly picked window. */
  onChange: (range: PeriodRange) => void
}

/**
 * @param props - copy, the picked window, and the change callback.
 * @returns the composite trigger with its quick-range and calendar popover.
 */
export function PeriodSelect({ t, value, onChange }: PeriodSelectProps) {
  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState(() => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() } })
  const [anchor, setAnchor] = useState<string | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const valueLabel = useMemo((): string => {
    if (value.kind !== 'custom') return t(QUICK.find(row => row.kind === value.kind)?.key ?? 'period30')
    if (value.from === undefined || value.to === undefined) return t('periodCustom')
    const short = (day: string): string => day.slice(5).replace('-', '.')
    return `${short(value.from)} - ${short(value.to)}`
  }, [t, value])

  const weeks = useMemo((): (string | null)[][] => {
    const first = new Date(Date.UTC(viewMonth.year, viewMonth.month, 1))
    const daysInMonth = new Date(Date.UTC(viewMonth.year, viewMonth.month + 1, 0)).getUTCDate()
    const cells: (string | null)[] = Array.from({ length: first.getUTCDay() }, () => null)
    for (let day = 1; day <= daysInMonth; day += 1) {
      const pad = (n: number): string => String(n).padStart(2, '0')
      cells.push(`${String(viewMonth.year)}-${pad(viewMonth.month + 1)}-${pad(day)}`)
    }
    const rows: (string | null)[][] = []
    for (let index = 0; index < cells.length; index += 7) rows.push(cells.slice(index, index + 7))
    return rows
  }, [viewMonth])

  const now = new Date()
  const atCurrentMonth = viewMonth.year === now.getFullYear() && viewMonth.month === now.getMonth()
  const inRange = (day: string): boolean => {
    if (value.kind !== 'custom' || value.from === undefined || value.to === undefined) return false
    return day >= value.from && day <= value.to
  }

  const pick = (day: string): void => {
    if (anchor === undefined) {
      setAnchor(day)
      onChange({ kind: 'custom', from: day, to: day })
      return
    }
    const [start, end] = anchor <= day ? [anchor, day] : [day, anchor]
    setAnchor(undefined)
    onChange({ kind: 'custom', from: start, to: end })
    setOpen(false)
  }

  return <div className={css.periodRoot} ref={rootRef}>
    <button type="button" className={css.periodTrigger} aria-expanded={open}
      aria-haspopup="dialog" onClick={() => { setOpen(current => !current) }}>
      <span className={css.periodLabel}>{t('periodLabel')}</span>
      <span className={css.periodValue}>{valueLabel}</span>
      <span className={css.periodCaret} aria-hidden="true">▾</span>
    </button>
    {open && <div className={css.periodPanel} role="dialog" aria-label={t('periodLabel')}>
      <nav className={css.periodQuick} aria-label={t('periodQuickNav')}>
        {QUICK.map(row => (
          <button key={row.kind} type="button" className={value.kind === row.kind ? `${css.periodOption} ${css.periodOptionActive}` : css.periodOption}
            aria-pressed={value.kind === row.kind}
            onClick={() => {
              setAnchor(undefined)
              if (row.kind === 'custom') {
                onChange({ kind: 'custom' })
                return
              }
              onChange({ kind: row.kind })
              setOpen(false)
            }}>
            {t(row.key)}
            {value.kind === row.kind && <span className={css.periodCheck} aria-hidden="true">✓</span>}
          </button>
        ))}
      </nav>
      {value.kind === 'custom' && <div className={css.periodCalendar}>
        <div className={css.calHead}>
          <span className={css.calTitle}>{t('calMonthTitle').replace('{year}', String(viewMonth.year)).replace('{month}', String(viewMonth.month + 1))}</span>
          <span className={css.calNav}>
            <button type="button" className={css.calNavButton} aria-label={t('calPrevMonth')}
              onClick={() => { setViewMonth(current => current.month === 0 ? { year: current.year - 1, month: 11 } : { year: current.year, month: current.month - 1 }) }}>‹</button>
            <button type="button" className={css.calNavButton} aria-label={t('calNextMonth')} disabled={atCurrentMonth}
              onClick={() => { setViewMonth(current => current.month === 11 ? { year: current.year + 1, month: 0 } : { year: current.year, month: current.month + 1 }) }}>›</button>
          </span>
        </div>
        <div className={css.calWeeks}>
          {['calSun', 'calMon', 'calTue', 'calWed', 'calThu', 'calFri', 'calSat'].map(key => (
            <span key={key} className={css.calWeekday}>{t(key as BillingKey)}</span>
          ))}
        </div>
        {weeks.map((week, weekIndex) => <div key={String(weekIndex)} className={css.calWeeks}>
          {Array.from({ length: 7 }, (_, dayIndex) => {
            const day = week[dayIndex] ?? null
            if (day === null) return <span key={String(dayIndex)} className={css.calDayBlank} />
            return <button key={day} type="button" className={inRange(day) ? `${css.calDay} ${css.calDayActive}` : css.calDay}
              aria-label={day} aria-pressed={inRange(day)} onClick={() => { pick(day) }}>
              {String(Number(day.slice(8)))}
            </button>
          })}
        </div>)}
      </div>}
    </div>}
  </div>
}
