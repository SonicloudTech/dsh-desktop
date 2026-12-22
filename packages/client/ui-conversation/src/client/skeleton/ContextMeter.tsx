/** Composer context-occupancy meter: a ring and percentage below the card fed
 * by the `contextPressure` projection. Renders nothing until a provider
 * reports both pressure and a route capacity. Occupancy stays a share only —
 * the token figures behind it are not part of the shipped surface. */

import type { UseProjection } from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: the `contextPressure` projection key merge.
import type {} from '@deepseek-ai/dsh-token-meter/client'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerBarProps } from '../contract/slots.ts'
import { contextOccupancy } from '../context-occupancy.ts'
import css from './ContextMeter.module.css'

/** Ring geometry: 14px viewBox, 2px stroke. */
const RADIUS = 5.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export interface ContextMeterProps {
  useProjection: UseProjection
  /** The owning bar's locale seat, passed down as a plain prop. */
  t: ComposerBarProps['t']
}

export function ContextMeter({ useProjection, t }: ContextMeterProps) {
  const pressure = useProjection('contextPressure')
  const context = contextOccupancy(pressure)
  if (context === null) return null
  const percent = context.percent
  const reading = `${percent}%`

  return (
    <span className={css.root}>
      <Tooltip label={t('context.aria', { percent: reading })} side="top" delayMs={200}>
        {/* Button-shaped reading: keeps the accessible name and snapshot
            serialization the panel era shipped, while tabIndex -1 and the
            missing handler leave it inert (nothing opens — the token figures
            behind the share are not part of the shipped surface). */}
        <button type="button" tabIndex={-1} className={css.reading} aria-label={t('context.aria', { percent: reading })}>
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
            <circle className={css.track} cx="7" cy="7" r={RADIUS} />
            <circle
              className={css.fill}
              cx="7" cy="7" r={RADIUS}
              strokeDasharray={`${CIRCUMFERENCE * percent / 100} ${CIRCUMFERENCE}`}
              transform="rotate(-90 7 7)"
            />
          </svg>
          <span>{reading}</span>
        </button>
      </Tooltip>
    </span>
  )
}
