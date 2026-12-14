/** Live purchase dialog: package choice over the sale list, dynamic channels, and a demo-code
 * placeholder whose buy button is the only order entry. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import qrcode from 'qrcode-generator'
import { IconCloseOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { BillingData, OrderDraft, PackageOffer } from './billing-data.ts'
import { discountRatio, ORDER_TTL_MS } from './billing-data.ts'
import type { BillingKey } from './locales.ts'
import css from './Billing.module.css'

/** Props of the purchase dialog. */
export interface PurchaseDialogProps {
  /** Localized copy. */
  t: (key: BillingKey) => string
  /** The credits data seam. */
  data: BillingData
  /** Credits balance shown in the dialog header, already formatted. */
  remainingLabel: string
  /** Close the dialog. */
  close: () => void
}

/** Poll cadence: dense while the user is mid-scan, relaxed afterwards. */
const POLL_FAST_MS = 3_000
const POLL_FAST_WINDOW_MS = 2 * 60_000
const POLL_SLOW_MS = 10_000
/** Consecutive query failures before the unstable notice shows. */
const POLL_JITTER_LIMIT = 3

/** The pre-order placeholder code: a real version-3 QR carrying the harness
 * origin, rendered at the prototype's 0.25 ink opacity behind the buy button. */
const DEMO_QR_PATH: string = (() => {
  const qr = qrcode(3, 'M')
  qr.addData('https://harness.sonicrhino.cc')
  qr.make()
  const count = qr.getModuleCount()
  const parts: string[] = []
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) parts.push(`M${String(col)} ${String(row)}h1v1h-1z`)
    }
  }
  return parts.join('')
})()

/**
 * @param props - copy, the data seam, the newest online device serial, the remaining-balance label, and close/paid callbacks.
 * @returns the purchase dialog with the full live payment flow.
 */
export function PurchaseDialog({ t, data, remainingLabel, close }: PurchaseDialogProps) {
  const [offers, setOffers] = useState<readonly PackageOffer[]>([])
  const [channels, setChannels] = useState<readonly { payChannel: string; remark: string }[]>([])
  const [offersFailed, setOffersFailed] = useState(false)
  const [channelsFailed, setChannelsFailed] = useState(false)
  const [selected, setSelected] = useState<number | undefined>(undefined)
  const [channel, setChannel] = useState<string>('wechat')
  const [order, setOrder] = useState<OrderDraft | undefined>(undefined)
  const [qrImage, setQrImage] = useState<string | undefined>(undefined)
  const [qrFailed, setQrFailed] = useState(false)
  const [unstable, setUnstable] = useState(false)
  const [createFailed, setCreateFailed] = useState<string | undefined>(undefined)
  const [submitting, setSubmitting] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const paidRef = useRef(false)

  // Opening the dialog resolves the sale list and the enabled channels and
  // preselects the prototype's default: the second package, paid by WeChat.
  // Either catalog failing surfaces a notice with a retry instead of a dead
  // unexplained dialog. No order endpoint runs until the buy button on the
  // code is clicked.
  const loadCatalog = useCallback(() => {
    setOffersFailed(false)
    setChannelsFailed(false)
    void data.packages().then((rows) => {
      if ('failed' in rows) { setOffersFailed(true); return }
      setOffers(rows)
      setSelected(current => current ?? rows[1]?.id ?? rows[0]?.id)
    }).catch(() => setOffersFailed(true))
    void data.payChannels().then((rows) => {
      if ('failed' in rows) { setChannelsFailed(true); return }
      setChannels(rows)
      if (!rows.some(row => row.payChannel === 'wechat')) setChannel(rows[0]?.payChannel ?? 'wechat')
    }).catch(() => setChannelsFailed(true))
  }, [data])
  useEffect(() => { loadCatalog() }, [loadCatalog])

  // One shared clock for the countdown; runs only while a code is on screen.
  const ticking = order !== undefined
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [ticking])

  // Render the payment payload: a QR for the weixin/alipay payloads, a
  // fallback note when the payload will not encode. qrcode-generator is a
  // pure-JS browser-safe encoder (no fs), so the bundle stays sandbox-clean.
  useEffect(() => {
    if (order === undefined) { setQrImage(undefined); setQrFailed(false); return }
    if (order.codeUrl === '') { setQrImage(undefined); setQrFailed(true); return }
    try {
      const qr = qrcode(0, 'M')
      qr.addData(order.codeUrl)
      qr.make()
      setQrImage(qr.createDataURL(6, 0))
      setQrFailed(false)
    } catch {
      setQrImage(undefined)
      setQrFailed(true)
    }
  }, [order])

  const expired = order !== undefined && now - order.createdAt >= ORDER_TTL_MS

  // A pending order always mirrors the current pick: changing the package or
  // the channel drops back to the demo code, and the buy button on the code
  // is the only way to place the next order. Paid banners stay until close.
  useEffect(() => {
    if (order === undefined || order.status !== 'pending') return
    if (selected === order.packageId && channel === order.payChannel) return
    paidRef.current = false
    setOrder(undefined)
  }, [order, selected, channel])

  // Poll the open order with a self-rescheduling tick. The cadence re-derives
  // every round so the two-minute dense window hands off to the relaxed one
  // without an order change; terminal states stop the chain (paid, or the
  // client-side TTL expiry that `statusOf` derives over wire status 0); a
  // dropped order ignores its in-flight result via the alive guard; and an
  // unchanged pending response never re-sets the order, so the chain itself
  // is not torn down and recreated each round. Transient failures count
  // toward the unstable notice instead of killing the poll.
  useEffect(() => {
    if (order === undefined || order.status !== 'pending' || paidRef.current) return
    let alive = true
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const delay = (): number => Date.now() - order.createdAt < POLL_FAST_WINDOW_MS ? POLL_FAST_MS : POLL_SLOW_MS
    const tick = (): void => {
      if (!alive) return
      void data.queryOrder(order.orderNo).then((result) => {
        if (!alive) return
        if ('failed' in result) {
          failures += 1
          setUnstable(failures >= POLL_JITTER_LIMIT)
          return
        }
        failures = 0
        setUnstable(false)
        if (result.status === 'paid') {
          paidRef.current = true
          setOrder(result)
        } else if (result.status !== order.status) {
          setOrder(result)
        }
      }).catch(() => {
        if (!alive) return
        failures += 1
        setUnstable(failures >= POLL_JITTER_LIMIT)
      }).finally(() => {
        if (alive) timer = setTimeout(tick, delay())
      })
    }
    timer = setTimeout(tick, delay())
    return () => { alive = false; if (timer !== undefined) clearTimeout(timer) }
  }, [order, data])

  /** Place one order; in-flight re-entries and empty payment payloads fail back to the demo code. */
  const placeOrder = useCallback((packageId: number, payChannel: string): void => {
    if (submitting) return
    setSubmitting(true)
    setCreateFailed(undefined)
    void data.createOrder(packageId, payChannel).then((result) => {
      if ('failed' in result) { setCreateFailed(result.failed.message ?? t('failedTitle')); return }
      if (result.codeUrl === '') { setCreateFailed(t('createNoCode')); return }
      paidRef.current = false
      setOrder(result)
    }).catch(() => setCreateFailed(t('failedTitle'))).finally(() => { setSubmitting(false) })
  }, [submitting, data, t])

  const submit = useCallback((): void => {
    if (selected === undefined || order !== undefined) return
    placeOrder(selected, channel)
  }, [selected, channel, order, placeOrder])

  // Refresh on expiry re-places the order with the pick already on screen;
  // the revert rule keeps the displayed order equal to that pick.
  const refreshOrder = useCallback((): void => {
    if (order === undefined) return
    placeOrder(selected ?? order.packageId, channel === '' ? order.payChannel : channel)
  }, [order, selected, channel, placeOrder])

  const offer = useMemo(
    () => offers.find(row => row.id === selected)
      ?? (order !== undefined
        ? {
          id: order.packageId, title: order.packageTitle, points: order.points,
          priceFen: order.amountFen, originalPriceFen: order.amountFen,
        } as PackageOffer
        : undefined),
    [offers, selected, order],
  )
  const payable = offer === undefined ? '—' : `¥${String((offer.priceFen / 100).toLocaleString('zh-CN'))}`
  const countdown = order === undefined ? '' : formatCountdown(Math.max(0, order.createdAt + ORDER_TTL_MS - now))
  const channelName = (key: string): string => {
    if (key === 'wechat') return t('channelWechat')
    if (key === 'alipay') return t('channelAlipay')
    return channels.find(row => row.payChannel === key)?.remark ?? key
  }
  // Closing the paid banner fires the revision broadcast once more: the
  // detection-time refresh can still read a pre-credit balance (payment and
  // crediting are server-side sequential), and the later close-time beat is
  // when the points have usually landed. Pending and idle closes stay silent.
  const settleClose = useCallback((): void => {
    if (order?.status === 'paid') data.refresh()
    close()
  }, [order, data, close])

  if (order !== undefined && order.status === 'paid') {
    return <Modal open headless title={t('paidTitle')} onClose={settleClose} className={css.successDialog as string}>
      <div className={css.successBody}>
        <span className={css.successBadge} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4.5 12.5l5 5 10-11" />
          </svg>
        </span>
        <h3 className={css.successTitle}>{t('paidTitle')}</h3>
        <p className={css.successSub}>{t('paidSummary')
          .replace('{points}', order.points.toLocaleString('zh-CN'))
          .replace('{title}', order.packageTitle)}</p>
        <p className={css.successNote}>{t('paidNote').replace('{order}', order.orderNo)}</p>
        <button type="button" className={css.successDone} onClick={settleClose}>{t('paidDone')}</button>
      </div>
    </Modal>
  }

  return <Modal open headless title={t('purchaseTitle')} onClose={close} className={css.dialog as string}>
    <div className={css.dialogHead}>
      <h2 className={css.dialogTitle}>{t('purchaseTitle')}</h2>
      <button type="button" className={css.closeButton} aria-label={t('closePurchase')} onClick={close}>
        <IconCloseOutlineRegular size={14} />
      </button>
    </div>
    <div className={css.dialogBody}>
      <p className={css.remainingLine}>
        <span className={css.secondary}>{t('balancePoints')}</span>
        <strong className={css.remainingValue}>{remainingLabel}</strong>
        <span className={css.secondary + ' ' + css.purchaseNote}>{t('purchaseNote')}</span>
      </p>

      {(offersFailed || channelsFailed) && <div className={css.notice} role="alert">
        {t('failedTitle')}
        <button type="button" className={css.retryButton} onClick={loadCatalog}>{t('retry')}</button>
      </div>}

      <div role="radiogroup" aria-label={t('choosePackage')} className={css.offerGrid}>
        {offers.map(row => (
          <button key={row.id} type="button" role="radio" aria-checked={row.id === selected}
            className={row.id === selected ? `${css.offer} ${css.offerSelected}` : css.offer}
            onClick={() => { setSelected(row.id) }}>
            <span className={css.offerDiscount}>{t('discountFold')
              .replace('{fold}', String(parseFloat((discountRatio(row) * 10).toFixed(2))))
              .replace('{percent}', String(Math.round((1 - discountRatio(row)) * 100)))}</span>
            <span className={css.offerPoints}>{row.points.toLocaleString('zh-CN')}<span className={css.offerUnit}> {t('creditsUnit')}</span></span>
            <span className={css.offerPrice}>¥{String((row.priceFen / 100).toLocaleString('zh-CN'))}
              <span className={css.offerOriginal}>¥{String(row.originalPriceFen / 100)}</span>
            </span>
            <span className={css.offerCaption}>{row.title}</span>
            {row.id === selected && <span className={css.offerCheck} aria-hidden="true">✓</span>}
          </button>
        ))}
      </div>

      <div className={css.paymentPanel}>
        <div className={css.qrCell}>
          {order === undefined
            ? <div className={css.qrIdle}>
              <svg className={css.qrDemo} viewBox="0 0 29 29" aria-hidden="true">
                <path fill="currentColor" d={DEMO_QR_PATH} />
              </svg>
              <button type="button" className={css.qrIdleCenter + ' ' + css.buyHit}
                disabled={submitting || selected === undefined || channels.length === 0} onClick={submit}>{t('buyNow')}</button>
              <span className={css.qrIdleHint}>{t('qrIdleHint')}</span>
            </div>
            : <>
              {qrImage !== undefined
                ? <img className={css.qrImage} src={qrImage} alt={t('qrTitle')} />
                : <div className={css.qrBox} aria-hidden="true">▛▟</div>}
              {qrFailed
                ? <button type="button" className={css.qrOverlayHit} aria-label={t('orderRefresh')} onClick={refreshOrder}>
                  <span className={css.secondary}>{t('qrFailed')}</span></button>
                : expired
                  ? <button type="button" className={css.qrOverlayHit} aria-label={t('orderRefresh')} onClick={refreshOrder}>
                    <span className={css.secondary}>{t('orderExpired')}</span></button>
                  : <button type="button" className={css.qrHit} aria-label={t('qrCheckNow')} onClick={() => {
                    void data.queryOrder(order.orderNo).then((result) => {
                      if (!('failed' in result) && result.status === 'paid' && !paidRef.current) {
                        paidRef.current = true
                        setOrder(result)
                      }
                    }).catch(() => undefined)
                  }}><span className={css.countdownBadge}>{countdown}</span></button>}
            </>}
        </div>
        <div className={css.paymentInfo}>
          <div role="radiogroup" aria-label={t('payChannelLabel')} className={css.methodRow}>
            {channels.map(row => (
              <button key={row.payChannel} type="button" role="radio" aria-checked={row.payChannel === channel}
                className={row.payChannel === channel ? `${css.methodPill} ${css.methodSelected}` : css.methodPill}
                onClick={() => { setChannel(row.payChannel) }}>
                <span className={css.channelBadge} aria-hidden="true">{channelName(row.payChannel).slice(0, 1)}</span>{channelName(row.payChannel)}
              </button>
            ))}
          </div>
          <dl className={css.summaryList}>
            <div className={css.summaryRow}><dt className={css.secondary}>{t('orderQty')}</dt>
              <dd>{offer === undefined ? '—' : `${offer.points.toLocaleString('zh-CN')} ${t('creditsUnit')} × 1`}</dd></div>
            <div className={css.summaryRow}><dt className={css.secondary}>{t('orderValidUntil')}</dt><dd>{order === undefined ? '—' : formatDay(order.createdAt + ORDER_TTL_MS)}</dd></div>
            <div className={css.summaryRow}><dt className={css.secondary}>{t('orderPayable')}</dt><dd>{payable}</dd></div>
            {order !== undefined && <div className={css.summaryRow}><dt className={css.secondary}>{t('colOrder')}</dt><dd>{order.orderNo}</dd></div>}
          </dl>
          {unstable && <p className={css.unstableNote} role="status">{t('pollUnstable')}</p>}
          {createFailed !== undefined && <p className={css.unstableNote} role="alert">{createFailed}</p>}
        </div>
      </div>
    </div>
  </Modal>
}

/** `mm:ss` from remaining milliseconds. */
function formatCountdown(ms: number): string {
  const total = Math.floor(ms / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** `YYYY-MM-DD` for the validity row. */
function formatDay(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
