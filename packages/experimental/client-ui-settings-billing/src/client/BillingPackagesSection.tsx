/** Credits packages settings section: balance hero, package usage list, stats, trend card,
 * and the purchase dialog, matching the product prototype. */
import { Fragment, useEffect, useRef, useState } from 'react'
import { IconChevronLeftOutlineMedium, IconChevronRightOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  BillingBalanceResult, BillingData, BillingFailure, PackageUsage, UsageStatsResult, UsageTrend as UsageTrendData,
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
  const [revision, setRevision] = useState(0)
  const [usage, setUsage] = useState<readonly PackageUsage[]>()
  const [usageFailure, setUsageFailure] = useState<BillingFailure>()
  const [usageAttempt, setUsageAttempt] = useState(0)
  const [page, setPage] = useState(1)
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

  useEffect(() => data.onRevision(() => { setRevision(value => value + 1) }), [data])

  useEffect(() => {
    let alive = true
    void data.balance().then((result) => {
      if (alive) setBalance(result)
    }).catch(() => {
      if (alive) setBalance({ ok: false, failure: { reason: 'network' } })
    })
    return () => { alive = false }
  }, [data, revision])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setUsageFailure(undefined)
    void data.packageUsage(signal).then((result) => {
      if (signal.aborted) return
      if ('failed' in result) {
        if (result.failed.reason === 'expired' || result.failed.reason === 'no-session') setUsage(undefined)
        setUsageFailure(result.failed)
        return
      }
      setUsage(result)
      setPage(1)
    }).catch(() => {
      if (!signal.aborted) setUsageFailure({ reason: 'network' })
    })
    return () => { controller.abort() }
  }, [data, revision, usageAttempt])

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
        <button type="button" className={css.retryButton} onClick={() => { setRevision(value => value + 1) }}>{t('retry')}</button>
      </div>
    </section>
  }

  const value = balance.value
  const nearest = usageFailure === undefined
    ? usage?.find(row => row.status === 'available' && row.expireAt !== null)
    : undefined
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
      <div className={css.usageHeading}>
        <h3 className={css.heading}>{t('usageTitle')}</h3>
        {usage !== undefined && usage.length > 0 && <span>{t('usageTotal').replace('{count}', String(usage.length))}</span>}
      </div>
      {usage !== undefined && usage.length > 0 && <PackageCards t={t} usage={usage} page={page} setPage={setPage} />}
      {usageFailure !== undefined
        ? <div className={css.usageNotice} role="status">
          {usageFailure.reason === 'no-session' || usageFailure.reason === 'expired' ? t('guestTitle')
            : <>{t('usageFailed')}<button type="button" className={css.retryButton}
              onClick={() => { setUsageAttempt(value => value + 1) }}>{t('retry')}</button></>}
        </div>
        : usage === undefined
          ? <div className={css.skeletonBlock} aria-busy="true" style={{ height: 118 }} />
          : usage.length === 0 && <div className={css.usageNotice}>{t('usageEmpty')}</div>}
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

const CARDS_PER_PAGE = 3
const statusKeys = {
  available: 'usageAvailable', exhausted: 'usageExhausted', expired: 'usageExpired',
} as const

/** Only the cards change page. Balance, nearest expiry and consumption stay account-wide. */
function PackageCards({ t, usage, page, setPage }: {
  t: BillingPackagesProps['t']
  usage: readonly PackageUsage[]
  page: number
  setPage: (page: number) => void
}) {
  const pages = Math.ceil(usage.length / CARDS_PER_PAGE)
  const start = (page - 1) * CARDS_PER_PAGE
  const cards = usage.slice(start, start + CARDS_PER_PAGE)
  const numbers = pages <= 5
    ? Array.from({ length: pages }, (_, index) => index + 1)
    : [1, Math.max(2, Math.min(page, pages - 1)), pages]
  return <>
    <div className={css.listCard} data-paged={pages > 1}>
      {cards.map((card) => {
        const percent = card.points > 0 ? Math.max(0, Math.min(100, Math.round(card.consumed / card.points * 100))) : 0
        return <div key={card.id} className={css.usageRow} data-status={card.status}>
          <div className={css.usageHead}>
            <div className={css.usageTitle}>
              <span>{card.title}</span>
              <span className={css.usageStatus}>{t(statusKeys[card.status])}</span>
            </div>
            <span className={css.usageNumber}>{t(card.status === 'expired' ? 'usageLost' : 'usageRemaining')
              .replace('{value}', card.remaining.toLocaleString('zh-CN'))}</span>
          </div>
          <div className={css.usageSub}>{t('usageUsed')
            .replace('{used}', card.consumed.toLocaleString('zh-CN'))
            .replace('{total}', card.points.toLocaleString('zh-CN'))}
          {' · ' + (card.expireAt === null ? t('usageExpiresNever') : t('usageExpires').replace('{value}', formatStamp(card.expireAt)))}</div>
          <div className={css.track} role="progressbar" aria-label={card.title} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div className={css.trackFill} style={{ width: `${String(percent)}%` }} />
          </div>
        </div>
      })}
    </div>
    {pages > 1 && <nav className={css.usagePager} aria-label={t('usageTitle')}>
      <span aria-live="polite">{t('usageRange').replace('{start}', String(start + 1))
        .replace('{end}', String(start + cards.length)).replace('{total}', String(usage.length))}</span>
      <div className={css.pager}>
        <button type="button" className={css.pageButton} disabled={page === 1} aria-label={t('prevPage')} onClick={() => { setPage(page - 1) }}>
          <IconChevronLeftOutlineMedium size={14} />
        </button>
        {numbers.map((number, index) => <Fragment key={number}>
          {number > (numbers[index - 1] ?? 0) + 1 && <span aria-hidden="true">…</span>}
          <button type="button" className={css.pageButton} aria-current={page === number ? 'page' : undefined}
            onClick={() => { setPage(number) }}>{number}</button>
        </Fragment>)}
        <button type="button" className={css.pageButton} disabled={page === pages} aria-label={t('nextPage')} onClick={() => { setPage(page + 1) }}>
          <IconChevronRightOutlineMedium size={14} />
        </button>
      </div>
    </nav>}
  </>
}
