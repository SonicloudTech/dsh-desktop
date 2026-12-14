/** Credits packages settings section: balance hero, package usage list, stats, trend card,
 * and the purchase dialog, matching the product prototype. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  BillingBalanceResult, BillingData, PackageUsage, UsageStatsResult, UsageTrend as UsageTrendData,
} from './billing-data.ts'
import { formatStamp } from './billing-data.ts'
import { PurchaseDialog } from './PurchaseDialog.tsx'
import { UsageTrend } from './UsageTrend.tsx'
import { PeriodRange, PeriodSelect, rangeToDays } from './PeriodSelect.tsx'
import type { BillingKey } from './locales.ts'
import css from './Billing.module.css'

/** One stat's display text: the value once loaded, an em dash while pending or failed. */
function formatStat(stats: UsageStatsResult | undefined, render: (value: { credits: number; tokensIn: number; tokensOut: number }) => string, pending = '—'): string {
  if (stats === undefined) return pending
  if (!stats.ok) return pending
  return render(stats.value)
}

/** Props of the packages section. */
export interface BillingPackagesProps {
  /** Localized copy. */
  t: (key: BillingKey) => string
  /** The credits data seam. */
  data: BillingData
  /** One-shot deep-open intent from the settings launcher, if any. */
  intent?: string | undefined
  /** Clear the consumed intent so a later plain open does not replay it. */
  clearIntent?: (() => void) | undefined
}

/**
 * @param props - copy, the data seam, and the online-device serial source.
 * @returns the credits packages settings page.
 */
export function BillingPackagesSection({ t, data, intent, clearIntent }: BillingPackagesProps) {
  const [balance, setBalance] = useState<BillingBalanceResult | undefined>(undefined)
  const [usage, setUsage] = useState<readonly PackageUsage[]>([])
  const [expanded, setExpanded] = useState(false) // fold beyond three cards
  const VISIBLE_CARDS = 3
  const [period, setPeriod] = useState<PeriodRange>({ kind: 'last30' })
  const [stats, setStats] = useState<UsageStatsResult | undefined>(undefined)
  const [trend, setTrend] = useState<UsageTrendData | undefined>(undefined)
  const [visible, setVisible] = useState<ReadonlySet<number> | undefined>(undefined)
  const [purchaseOpen, setPurchaseOpen] = useState(false)

  // A launcher deep-open ('purchase') shows the dialog immediately; consuming
  // the intent once keeps a later plain visit on the packages page.
  useEffect(() => {
    if (intent !== 'purchase') return
    setPurchaseOpen(true)
    clearIntent?.()
  }, [intent, clearIntent])
  const nowRef = useRef(Date.now())

  const loadBalance = useCallback(() => {
    void data.balance().then(setBalance).catch(() => setBalance({ ok: false, failure: { reason: 'network' } }))
  }, [data])

  const loadUsage = useCallback(() => {
    void data.packageUsage().then(setUsage).catch(() => undefined)
  }, [data])

  useEffect(() => {
    loadBalance()
    loadUsage()
    // A paid order anywhere on the page refreshes the balance and usage together.
    return data.onRevision(() => { loadBalance(); loadUsage() })
  }, [data, loadBalance, loadUsage])

  // One window fetch feeds the stat cards and the stacked chart together, so
  // the consume summary is requested once per window; retry bumps the attempt
  // counter to re-run the same effect. The alive guard keeps a late response
  // from a replaced window (or unmount) from overwriting the current one.
  const statsKey = period.kind === 'custom' ? `custom|${period.from ?? ''}|${period.to ?? ''}` : period.kind
  const [overviewAttempt, setOverviewAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    const { start, end } = rangeToDays(period, nowRef.current)
    void data.usageOverview(start, end).then((result) => {
      if (!alive) return
      setStats(result.stats)
      setTrend(result.trend)
      // Every window response resets the model filter to all-on: a filter
      // picked on an older window must not silently hide a newer window's models.
      if (result.stats.ok) setVisible(new Set(result.trend.series.map(series => series.modelId)))
    }).catch(() => {
      if (!alive) return
      setStats({ ok: false, failure: { reason: 'network' } })
      setTrend({ series: [] })
    })
    return () => { alive = false }
  }, [data, statsKey, overviewAttempt])

  const toggleModel = (modelId: number): void => {
    setVisible((current) => {
      if (current === undefined) return current
      if (current.has(modelId) && current.size > 1) {
        const next = new Set(current)
        next.delete(modelId)
        return next
      }
      const next = new Set(current)
      next.add(modelId)
      return next
    })
  }

  if (balance === undefined) {
    return <section className={css.section} aria-label={t('navPackages')} aria-busy="true">
      <div className={css.skeletonBlock} style={{ height: 118 }} />
      <div className={css.skeletonBlock} style={{ height: 280 }} />
      <div className={css.skeletonBlock} style={{ height: 150 }} />
    </section>
  }
  if (!balance.ok) {
    if (balance.failure.reason === 'no-session' || balance.failure.reason === 'expired') {
      return <section className={css.section} aria-label={t('navPackages')}>
        <div className={css.notice}>{t('guestTitle')}</div>
      </section>
    }
    return <section className={css.section} aria-label={t('navPackages')}>
      <div className={css.notice}>
        {t('failedTitle')}
        <button type="button" className={css.retryButton} onClick={loadBalance}>{t('retry')}</button>
      </div>
    </section>
  }

  const value = balance.value
  const nearest = usage[0]
  const cards = expanded ? usage : usage.slice(0, VISIBLE_CARDS)
  const hidden = Math.max(0, usage.length - VISIBLE_CARDS)
  const filteredTrend = trend === undefined || visible === undefined
    ? undefined
    : { series: trend.series.filter(series => visible.has(series.modelId)) }
  return <section className={css.section} aria-label={t('navPackages')}>
    <div className={css.balanceCard}>
      <div>
        <div className={css.balanceLabel}>{t('balancePoints')}</div>
        <div className={css.balanceValue}>{value.points.toLocaleString('zh-CN')}
          <span className={css.balanceUnit}> {t('creditsUnit')}</span>
        </div>
        {nearest !== undefined && nearest.expireAt !== null && <small className={css.balanceExpiry}>{t('nearestExpiry')
          .replace('{date}', formatStamp(nearest.expireAt))
          .replace('{credits}', nearest.remaining.toLocaleString('zh-CN'))}</small>}
      </div>
      <button type="button" className={css.inkButton} onClick={() => { setPurchaseOpen(true) }}>{t('buy')}</button>
    </div>

    <div>
      <h3 className={css.heading}>{t('usageTitle')}</h3>
      <div className={css.listCard}>
        {cards.map((card) => {
          const used = card.consumed
          const percent = Math.min(100, Math.round(used / card.points * 100))
          return <div key={card.id} className={css.usageRow}>
            <div className={css.usageHead}>
              <span>{card.title}</span>
              <span className={css.num}>{t('usageRemaining').replace('{value}', card.remaining.toLocaleString('zh-CN'))}</span>
            </div>
            <div className={css.usageSub}>{t('usageUsed')
              .replace('{used}', used.toLocaleString('zh-CN'))
              .replace('{total}', card.points.toLocaleString('zh-CN'))}
            {' · ' + (card.expireAt === null ? t('usageExpiresNever') : t('usageExpires').replace('{value}', formatStamp(card.expireAt)))}</div>
            <div className={css.track} role="progressbar" aria-label={t('usageTitle')} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className={css.trackFill} style={{ width: `${String(percent)}%` }} />
            </div>
          </div>
        })}
      </div>
      {!expanded && hidden > 0 && (
        <button type="button" className={css.moreButton} onClick={() => { setExpanded(true) }}>
          {t('expandMore').replace('{count}', String(hidden))}
        </button>
      )}
    </div>

    <div>
      <PeriodSelect t={t} value={period} onChange={setPeriod} />
      {stats !== undefined && !stats.ok && (stats.failure.reason === 'no-session' || stats.failure.reason === 'expired')
        ? <div className={css.notice}>{t('guestTitle')}</div>
        : <div className={css.statGrid}>
          <div className={css.statCard}>
            <div className={css.statLabel}>{t('statsCredits')}</div>
            <div className={css.statValue}>{formatStat(stats, current => String(current.credits))}</div>
            <div className={css.statHint}>{t('statsCreditsHint')}</div>
          </div>
          <div className={css.statCard}>
            <div className={css.statLabel}>{t('statsTokens')}</div>
            <div className={css.statValue}>{formatStat(stats, current => (current.tokensIn + current.tokensOut).toLocaleString('zh-CN'))}</div>
            <div className={css.statHint}>{formatStat(stats, current => t('statsTokensDetail')
              .replace('{input}', current.tokensIn.toLocaleString('zh-CN'))
              .replace('{output}', current.tokensOut.toLocaleString('zh-CN')), '')}</div>
          </div>
          {stats !== undefined && !stats.ok && <div className={css.notice}>
            {t('failedTitle')}
            <button type="button" className={css.retryButton} onClick={() => { setOverviewAttempt(current => current + 1) }}>{t('retry')}</button>
          </div>}
        </div>}
    </div>

    <div className={css.chartCard}>
      <div className={css.chartHead}>
        <h4 className={css.heading}>{t('trendTitle')}</h4>
        <span className={css.chartUnit}>{t('trendUnit')}</span>
      </div>
      {trend !== undefined && visible !== undefined && (
        <div className={css.pillRow} role="group" aria-label={t('trendTitle')}>
          {trend.series.map(series => (
            <button key={String(series.modelId)} type="button" className={css.filterPill}
              aria-pressed={visible.has(series.modelId)} onClick={() => { toggleModel(series.modelId) }}>
              <span className={css.seriesMark} style={{ background: series.color }} aria-hidden="true" />
              {series.name}
            </button>
          ))}
        </div>
      )}
      {filteredTrend !== undefined && (
        <div className={css.chartBody}>
          <UsageTrend trend={filteredTrend} trendTooltipTotal={t('trendTooltipTotal')} />
        </div>
      )}
    </div>

    {purchaseOpen && (
      <PurchaseDialog t={t} data={data}
        remainingLabel={value.points.toLocaleString('zh-CN')}
        close={() => { setPurchaseOpen(false) }} />
    )}
  </section>
}
