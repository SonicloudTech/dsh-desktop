/** Credit history settings section: point-package acquisitions in the prototype's table card, 5 rows per page. */
import { useCallback, useEffect, useState } from 'react'
import { IconChevronLeftOutlineMedium, IconChevronRightOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BillingData, PointRecordRow, PointRecordsPage } from './billing-data.ts'
import { formatStamp } from './billing-data.ts'
import type { BillingKey } from './locales.ts'
import css from './Billing.module.css'

/** Props of the records section. */
export interface BillingRecordsProps {
  /** Localized copy. */
  t: (key: BillingKey) => string
  /** The credits data seam. */
  data: BillingData
}

/**
 * @param props - copy and the data seam.
 * @returns the credit history settings page.
 */
export function BillingRecordsSection({ t, data }: BillingRecordsProps) {
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<PointRecordsPage | { failed: { reason: string } } | undefined>(undefined)

  const load = useCallback((target: number): void => {
    void data.pointRecords(target).then(setResult).catch(() => setResult({ failed: { reason: 'network' } }))
  }, [data])

  useEffect(() => { load(page) }, [load, page])

  // A paid order anywhere refreshes the ledger back to the newest page.
  useEffect(() => data.onRevision(() => { setPage(1); load(1) }), [data, load])

  if (result === undefined) {
    return <section className={css.section} aria-label={t('navRecords')} aria-busy="true">
      <div className={css.skeletonBlock} style={{ height: 40 }} />
      <div className={css.skeletonBlock} style={{ height: 320 }} />
    </section>
  }
  if ('failed' in result) {
    if (result.failed.reason === 'no-session' || result.failed.reason === 'expired') {
      return <section className={css.section} aria-label={t('navRecords')}>
        <div className={css.notice}>{t('guestTitle')}</div>
      </section>
    }
    return <section className={css.section} aria-label={t('navRecords')}>
      <div className={css.notice}>
        {t('failedTitle')}
        <button type="button" className={css.retryButton} onClick={() => { load(page) }}>{t('retry')}</button>
      </div>
    </section>
  }

  const { list, pageSize, total } = result
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const jump = (target: number): void => { if (target >= 1 && target <= pages) setPage(target) }

  return <section className={css.section} aria-label={t('navRecords')}>
    <div className={css.recordsHead}>
      <div>
        <h3 className={css.heading}>{t('recordsTitle')}</h3>
        <div className={css.recordsSub}>{t('recordsSubtitle')}</div>
      </div>
      <span className={css.recordsCount}>{t('recordsTotal').replace('{count}', total.toLocaleString('zh-CN'))}</span>
    </div>
    <div className={css.tableCard}>
      <table className={css.table}>
        <thead>
          <tr>
            <th>{t('colDesc')}</th>
            <th>{t('recordsAmount')}</th>
            <th>{t('recordsCredits')}</th>
            <th>{t('colDate')}</th>
            <th>{t('colOrder')}</th>
          </tr>
        </thead>
        <tbody>
          {list.length === 0 && <tr><td colSpan={5} className={css.muted}>{t('recordsEmpty')}</td></tr>}
          {list.map((row) => <PackageRow key={String(row.id)} row={row} t={t} />)}
        </tbody>
      </table>
    </div>
    <div className={css.pager}>
      <span>{t('pageOf').replace('{page}', String(page)).replace('{pages}', String(pages))}</span>
      <button type="button" className={css.pageButton} disabled={page === 1} aria-label={t('prevPage')} onClick={() => { jump(page - 1) }}>
        <IconChevronLeftOutlineMedium size={14} />
      </button>
      {pageNumbers(pages).map(number => (
        <button key={String(number)} type="button" className={css.pageButton}
          aria-current={number === page ? 'page' : undefined} onClick={() => { jump(number) }}>{String(number)}</button>
      ))}
      <button type="button" className={css.pageButton} disabled={page === pages} aria-label={t('nextPage')} onClick={() => { jump(page + 1) }}>
        <IconChevronRightOutlineMedium size={14} />
      </button>
    </div>
  </section>
}

/** Page numbers to offer, capped like the prototype's single row. */
function pageNumbers(pages: number): number[] {
  return Array.from({ length: pages }, (_, index) => index + 1).slice(0, 7)
}

/** Props of one package-acquisition row. */
interface PackageRowProps {
  row: PointRecordRow
  t: (key: BillingKey) => string
}

/** Render one acquisition: title with remaining note, yuan amount, credits, date, order. */
function PackageRow({ row, t }: PackageRowProps) {
  return <tr>
    <td>
      <div className={css.cellMain}>{row.title}</div>
      <div className={css.cellSub}>{t('recordsRemaining').replace('{left}', row.remaining.toLocaleString('zh-CN'))}</div>
    </td>
    <td>{row.amountFen === null ? t('orderNone') : `¥${String((row.amountFen / 100).toLocaleString('zh-CN'))}`}</td>
    <td>+{row.points.toLocaleString('zh-CN')}</td>
    <td>{formatStamp(row.createdAt)}</td>
    <td className={css.muted}>{row.orderId === null ? t('orderNone') : String(row.orderId)}</td>
  </tr>
}
