/** Stacked per-model credits trend rendered as one SVG bar chart, one color per model. */
import { useState } from 'react'
import type { UsageTrend } from './billing-data.ts'
import css from './Billing.module.css'

/** Props of the trend chart. */
export interface UsageTrendProps {
  /** Stacked series, oldest point first. */
  trend: UsageTrend
  /** Localized "total" label for the hover card header. */
  trendTooltipTotal: string
}

/**
 * Series colors, extracted from the product prototype's trend chart: the
 * first three are the prototype's exact values (mist blue, sage green, lilac);
 * the sand and steel hues extend the set for a fourth and fifth model, and
 * longer rosters cycle.
 */
export const TREND_SERIES_COLORS: readonly string[] = [
  '#7895D5', '#92B9AC', '#B4A6CF', '#D9B382', '#8FB0C9',
]

/**
 * The display color of one series by its position in the full roster, fixed
 * at trend construction; consumers read `series.color`, never re-derive.
 * @param index - position in the unfiltered series list.
 * @returns the palette color, cycling past five models.
 */
export function seriesColor(index: number): string {
  return TREND_SERIES_COLORS[index % TREND_SERIES_COLORS.length] ?? TREND_SERIES_COLORS[0] ?? '#7895D5'
}

const CHART_WIDTH = 760
const CHART_HEIGHT = 168
const PAD_LEFT = 30
const PAD_BOTTOM = 22
/** Bar width as a share of the day pitch, matching the prototype's slim bars. */
const BAR_SHARE = 0.6
/** Half of the hover card's max width, keeping a clamped card inside the chart. */
const TIP_HALF_WIDTH_PX = 140

/**
 * One day's tooltip rows: series that consumed credits, most first.
 * @param trend - the stacked series.
 * @param index - the day's position.
 * @returns the day's nonzero (credits, name, color) rows, credits-descending.
 */
function tipRows(trend: UsageTrend, index: number): { credits: number; name: string; color: string }[] {
  return trend.series
    .map(series => ({ credits: series.points[index]?.credits ?? 0, name: series.name, color: series.color }))
    .filter(row => row.credits > 0)
    .sort((left, right) => right.credits - left.credits)
}

/**
 * @param props - the stacked series and localized copy.
 * @returns the stacked bar chart with day ticks; the filter pills carry the legend.
 */
export function UsageTrend({ trend, trendTooltipTotal }: UsageTrendProps) {
  const [hover, setHover] = useState<number | undefined>(undefined)
  const days = trend.series[0]?.points.length ?? 0
  if (days === 0) return null
  const totals: number[] = []
  for (let index = 0; index < days; index += 1) {
    let sum = 0
    for (const series of trend.series) sum += series.points[index]?.credits ?? 0
    totals.push(sum)
  }
  const max = Math.max(4, Math.ceil(Math.max(...totals)))
  const pitch = (CHART_WIDTH - PAD_LEFT - 6) / days
  const barWidth = pitch * BAR_SHARE
  const scale = (value: number): number => CHART_HEIGHT - PAD_BOTTOM - (value / max) * (CHART_HEIGHT - PAD_BOTTOM - 6)
  const ticks = [0, Math.round(max / 2), max]
  const labelEvery = Math.max(1, Math.ceil(days / 5))
  const hoveredRows = hover === undefined ? [] : tipRows(trend, hover)
  const hoveredDay = hover === undefined ? '' : (trend.series[0]?.points[hover]?.day ?? '')
  const hoveredLeft = hover === undefined ? 0 : ((PAD_LEFT + hover * pitch + pitch / 2) / CHART_WIDTH) * 100
  return <div className={css.trendWrap}>
    <svg viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`} width="100%" height={CHART_HEIGHT}
      role="img" aria-label={totals.map((total, index) => `${trend.series[0]?.points[index]?.day ?? ''}: ${total.toFixed(1)}`).slice(0, 3).join(', ')}
      onMouseLeave={() => { setHover(undefined) }}>
      {ticks.map(tick => <g key={tick}>
        <text x={PAD_LEFT - 6} y={scale(tick) + 4} textAnchor="end" fontSize="10" fill="var(--dsw-alias-label-tertiary)">{String(tick)}</text>
        <line x1={PAD_LEFT} y1={scale(tick)} x2={CHART_WIDTH} y2={scale(tick)} stroke="var(--dsw-alias-border-l1)" strokeWidth="1" />
      </g>)}
      {Array.from({ length: days }, (_, index) => {
        let top = CHART_HEIGHT - PAD_BOTTOM
        const stacks: JSX.Element[] = []
        trend.series.forEach((series, seriesIndex) => {
          const value = series.points[index]?.credits ?? 0
          const height = (value / max) * (CHART_HEIGHT - PAD_BOTTOM - 6)
          if (height > 0.4) {
            top -= height
            stacks.push(<rect key={`${String(index)}-${String(seriesIndex)}`}
              x={PAD_LEFT + index * pitch + (pitch - barWidth) / 2} y={top} width={barWidth} height={height}
              fill={series.color} />)
          }
        })
        return <g key={String(index)}>{stacks}<rect x={PAD_LEFT + index * pitch} y={0} width={pitch} height={CHART_HEIGHT} fill="transparent"
          onMouseEnter={() => { setHover(index) }} />
        </g>
      })}
      {Array.from({ length: days }, (_, index) => index % labelEvery === 0 || index === days - 1 ? (
        <text key={String(index)} x={PAD_LEFT + index * pitch + pitch / 2} y={CHART_HEIGHT - 6} textAnchor="middle" fontSize="10" fill="var(--dsw-alias-label-tertiary)">
          {(trend.series[0]?.points[index]?.day ?? '').slice(5)}
        </text>
      ) : null)}
    </svg>
    {hover !== undefined && <div className={css.trendTip} role="tooltip"
      style={{ left: `clamp(${String(TIP_HALF_WIDTH_PX)}px, ${hoveredLeft.toFixed(2)}%, calc(100% - ${String(TIP_HALF_WIDTH_PX)}px))` }}>
      <div className={css.trendTipDate}>
        {hoveredDay.slice(5)}
        <strong className={css.trendTipTotal}>{trendTooltipTotal} {totals[hover]?.toFixed(2) ?? ''}</strong>
      </div>
      {hoveredRows.map(row => <div key={row.name} className={css.trendTipRow}>
        <i className={css.trendTipDot} style={{ background: row.color }} />
        <span className={css.trendTipName}>{row.name}</span>
        <span className={css.trendTipVal}>{row.credits.toFixed(2)}</span>
      </div>)}
    </div>}
  </div>
}
