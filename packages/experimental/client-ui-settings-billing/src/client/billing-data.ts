/**
 * The credit settings pages read balance and ledger data from phone login,
 * and package usage, purchases and analytics from billing. Paid orders
 * trigger a refresh of the balance, usage cards and ledger.
 *
 * @module @deepseek-ai/dsh-experimental-client-ui-settings-billing/billing-data
 */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  BillingResult, ShengyunConsumeSummary, ShengyunOrder, ShengyunPackageRow, ShengyunPayConfig, ShengyunPointPackage, ShengyunUsagePage,
} from '@deepseek-ai/dsh-api-billing-controller/types'
import type { PhoneLoginBalanceResult, PhoneLoginRecordValue, PhoneLoginRecordsResult } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import { seriesColor } from './UsageTrend.tsx'

/** Why one credits read failed; the pages map each reason onto distinct copy. */
export type BillingFailureReason =
  | 'no-session'
  | 'expired'
  | 'network'
  | 'rejected'

/** One classified failure with its backend message when the server rejected the call. */
export interface BillingFailure {
  readonly reason: BillingFailureReason
  readonly message?: string
}

/** One balance read over the points account (the server's sole unit). */
export interface BillingBalance {
  /** Remaining points. */
  readonly points: number
  /** Lifetime recharge total, point-denominated. */
  readonly totalRecharge: number
  /** Lifetime consumption total, point-denominated. */
  readonly totalConsumed: number
}

/** @returns `{ok:true}` carrying the balance, or the classified failure. */
export type BillingBalanceResult =
  | { readonly ok: true; readonly value: BillingBalance }
  | { readonly ok: false; readonly failure: BillingFailure }

/** Why one ledger row changed the balance. */
export type BillingRecordKind = 'recharge' | 'consume' | 'admin_adjust' | 'migrate' | 'gift'

/** One points-account ledger row, newest first. */
export interface BillingRecord {
  /** Why the balance changed. */
  readonly kind: BillingRecordKind
  /** Signed point delta; positive on credit, negative on consume. */
  readonly delta: number
  /** Whole-point delta on point-denominated rows (migrate), 0 otherwise. */
  readonly points: number
  /** Point balance after the change. */
  readonly balanceAfter: number
  /** Paid yuan amount in fen when the row carries one, null until the ledger serves it. */
  readonly amountFen: number | null
  /** Consuming model id, null on non-consume rows. */
  readonly modelId: number | null
  /** Owning package id, null on rows without one. */
  readonly packageId: number | null
  /** Recharge order id, null on non-recharge rows. */
  readonly orderId: number | null
  /** Server note; carries the model name on consume rows. */
  readonly remark: string
  /** Server-formatted creation time. */
  readonly createdAt: string
}

/** One ledger page, 20 rows as the platform serves them. */
export interface BillingRecordsPage {
  readonly list: readonly BillingRecord[]
  /** 1-based page number this page is. */
  readonly page: number
  readonly pageSize: number
  /** Full row count across every page. */
  readonly total: number
}

/** @returns `{ok:true}` carrying the page, or the classified failure. */
export type BillingRecordsResult =
  | { readonly ok: true; readonly value: BillingRecordsPage }
  | { readonly ok: false; readonly failure: BillingFailure }

/** One point-package acquisition the records page lists. */
export interface PointRecordRow {
  readonly id: number
  readonly title: string
  readonly points: number
  readonly remaining: number
  /** Paid yuan amount in fen; null while the backend leaves it unset. */
  readonly amountFen: number | null
  /** Owning order id, null when the package did not come from an order. */
  readonly orderId: number | null
  /** ISO time; null = no expiry (permanent). */
  readonly expireAt: string | null
  readonly createdAt: string
}

/** One page of point-package acquisitions, 5 rows per page. */
export interface PointRecordsPage {
  readonly list: readonly PointRecordRow[]
  /** 1-based page number this page is. */
  readonly page: number
  readonly pageSize: number
  /** Full row count across every page. */
  readonly total: number
}

/** One purchasable credit package. */
export interface PackageOffer {
  /** Package row id for order creation. */
  readonly id: number
  /** Positioning label, e.g. `轻量体验`. */
  readonly title: string
  /** Whole points the package grants. */
  readonly points: number
  /** Current price in fen. */
  readonly priceFen: number
  /** List price in fen; the ratio drives the discount label. */
  readonly originalPriceFen: number
}

/** One enabled payment channel. */
export interface PayChannelRow {
  /** Channel key, e.g. `wechat` / `alipay` / `paypal`. */
  readonly payChannel: string
  /** Channel display note. */
  readonly remark: string
}

/** One package in the usage list, including past grants and purchases. */
export interface PackageUsage {
  readonly id: number
  readonly title: string
  readonly status: 'available' | 'exhausted' | 'expired'
  readonly points: number
  readonly remaining: number
  /** Points already consumed within this package, as the server reports. */
  readonly consumed: number
  /** ISO time; null = permanent. */
  readonly expireAt: string | null
}

/** Payment lifecycle state of one order. */
export type OrderStatus = 'pending' | 'paid' | 'expired' | 'closed'

/** One recharge order the purchase dialog renders. */
export interface OrderDraft {
  readonly orderNo: string
  readonly packageId: number
  /** Order snapshot; survives the package leaving the sale list. */
  readonly packageTitle: string
  readonly payChannel: string
  /** Payment payload: `weixin://…` for WeChat, a link for others. */
  readonly codeUrl: string
  readonly amountFen: number
  readonly points: number
  /** Epoch milliseconds from the server creation time; drives the countdown. */
  readonly createdAt: number
  readonly status: OrderStatus
}

/** Usage totals over one day window. */
export interface UsageStats {
  readonly credits: number
  readonly tokensIn: number
  readonly tokensOut: number
}

/** @returns `{ok:true}` carrying the totals, or the classified failure. */
export type UsageStatsResult =
  | { readonly ok: true; readonly value: UsageStats }
  | { readonly ok: false; readonly failure: BillingFailure }

/** One model's per-day credits over one period (fixed until the endpoint ships). */
export interface UsageTrendSeries {
  readonly modelId: number
  readonly name: string
  /** Display color fixed at construction from the roster position; survives model filtering. */
  readonly color: string
  /** One `{day, credits}` point per day, oldest first. */
  readonly points: readonly { readonly day: string; readonly credits: number }[]
}

/** The stacked-trend payload for the usage chart. */
export interface UsageTrend {
  readonly series: readonly UsageTrendSeries[]
}

/** Operations shared by the two settings pages and the purchase dialog. */
export interface BillingData {
  /** Read the token-account balance. */
  balance(): Promise<BillingBalanceResult>
  /** Read one ledger page. */
  records(page: number): Promise<BillingRecordsResult>
  /** Read one page of point-package acquisitions (the records page). */
  pointRecords(page: number): Promise<PointRecordsPage | { readonly failed: BillingFailure }>
  /**
   * Read all usage pages before ranking available packages by expiry.
   * @param signal - stops further page requests when the view closes or refreshes.
   * @returns the complete list or the failure that interrupted the read.
   * @throws the cancellation reason if the live read is aborted.
   */
  packageUsage(signal?: AbortSignal): Promise<readonly PackageUsage[] | { readonly failed: BillingFailure }>
  /** List purchasable packages, sale rows only, or the classified failure. */
  packages(): Promise<readonly PackageOffer[] | { readonly failed: BillingFailure }>
  /** List enabled payment channels. */
  payChannels(): Promise<readonly PayChannelRow[] | { readonly failed: BillingFailure }>
  /** Create one recharge order for a package and channel. */
  createOrder(packageId: number, payChannel: string): Promise<OrderDraft | { readonly failed: BillingFailure }>
  /** Read one order's payment status. */
  queryOrder(orderNo: string): Promise<OrderDraft | { readonly failed: BillingFailure }>
  /** Read the usage totals and per-model daily credits over one inclusive day window in one
   * request; the stat cards and the chart share the response. */
  usageOverview(start: string, end: string): Promise<{ readonly stats: UsageStatsResult; readonly trend: UsageTrend }>
  /** Observe the revision broadcast — paid-order transitions and explicit {@link refresh} requests; returns the disposer. */
  onRevision(listener: () => void): () => void
  /** Fire the revision broadcast so mounted surfaces re-pull their data. */
  refresh(): void
}

/** The phone-login Remote face the live seam reads; the controller satisfies it. */
export interface PhoneLoginDataFace {
  /** @returns the transport envelope around the live balance read. */
  balance(): Promise<RemoteResult<PhoneLoginBalanceResult>>
  /**
   * Read one 20-row ledger page.
   * @param page - 1-based page number.
   */
  records(page: number): Promise<RemoteResult<PhoneLoginRecordsResult>>
}

/** The billing Remote face the live seam reads; the controller satisfies it. */
export interface BillingRemoteFace {
  payConfigs(): Promise<RemoteResult<BillingResult<{ configs: readonly ShengyunPayConfig[]; fallback: boolean }>>>
  packages(): Promise<RemoteResult<BillingResult<readonly ShengyunPackageRow[]>>>
  pointPackages(page: number, pageSize: number):
  Promise<RemoteResult<BillingResult<{ list: readonly ShengyunPointPackage[]; total: number }>>>
  usage(page: number, pageSize: number): Promise<RemoteResult<BillingResult<ShengyunUsagePage>>>
  consumeSummary(start: string, end: string, model?: string, modelIds?: readonly number[]):
  Promise<RemoteResult<BillingResult<ShengyunConsumeSummary>>>
  createOrder(packageId: number, payChannel: string): Promise<RemoteResult<BillingResult<ShengyunOrder>>>
  orderStatus(orderNo: string): Promise<RemoteResult<BillingResult<ShengyunOrder>>>
}

/**
 * Sort available packages by expiry, then permanent packages, then history.
 * Equal deadlines and historical packages retain their server order.
 * @param rows - usage rows in server order.
 * @returns the same rows, earliest deadline first.
 */
export function sortUsageByExpiry<T extends Pick<PackageUsage, 'status' | 'expireAt'>>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.status !== 'available') return b.status === 'available' ? 1 : 0
    if (b.status !== 'available') return -1
    if (a.expireAt === null) return b.expireAt === null ? 0 : 1
    if (b.expireAt === null) return -1
    return expiryTime(a.expireAt) - expiryTime(b.expireAt)
  })
}

/** Both the local fixture and the server can use a space between date and time. */
function expiryTime(stamp: string): number {
  return Date.parse(stamp.replace(' ', 'T'))
}

/** The usage endpoint supplies no account-wide nearest expiry or guaranteed sort order. */
async function readPackageUsage(billing: BillingRemoteFace, signal?: AbortSignal): ReturnType<BillingData['packageUsage']> {
  const pageSize = 20
  const rows = new Map<number, PackageUsage>()
  for (let page = 1; ; page++) {
    signal?.throwIfAborted()
    const result = await unwrap('user.token/usage', billing.usage(page, pageSize))
    signal?.throwIfAborted()
    if (!result.ok) return { failed: result.failure }
    const { list } = result.value
    const before = rows.size
    for (const row of list) {
      const expireAt = row.permanent ? null : row.expireTime
      const expired = row.expired || (expireAt !== null && expiryTime(expireAt) <= Date.now())
      rows.set(row.id, {
        id: row.id, title: row.name, points: row.points, remaining: row.remaining, consumed: row.consumed, expireAt,
        status: expired ? 'expired' : row.exhausted || row.remaining <= 0 ? 'exhausted' : 'available',
      })
    }
    if (list.length < pageSize) return sortUsageByExpiry([...rows.values()])
    // A server repeating the same full page must not keep the client polling.
    if (rows.size === before) return { failed: { reason: 'rejected' } }
  }
}

/** The order QR stays payable this long after creation. */
export const ORDER_TTL_MS = 30 * 60_000

/** Rows per page on the point-records page. */
export const POINT_RECORDS_PAGE_SIZE = 5

/**
 * Price ratio of one offer; the locale turns this into the discount label so
 * the number stays copy-free.
 * @param offer - the offer to ratio.
 * @returns price over list price, e.g. `0.9`.
 */
export function discountRatio(offer: PackageOffer): number {
  return offer.priceFen / offer.originalPriceFen
}

/**
 * Render one server stamp as a compact local-looking `YYYY-MM-DD HH:mm`.
 * @param iso - the server-formatted creation time.
 */
export function formatStamp(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16)
}

/** Classify one controller failure onto the page-facing shape. */
function failureOf(failure: { kind: string; message?: string }): BillingFailure {
  if (failure.kind === 'no-session' || failure.kind === 'expired') return { reason: failure.kind }
  if (failure.kind === 'rejected' && failure.message !== undefined) return { reason: 'rejected', message: failure.message }
  if (failure.kind === 'rejected') return { reason: 'rejected' }
  return { reason: 'network' }
}

/**
 * Unwrap one transport envelope around a controller result, classifying both
 * failure layers. Every failure logs one `[billing]` line naming the endpoint
 * and the classified reason, so packaged runs capture it under
 * `--enable-logging` and field reports carry the cause.
 * @param method - the endpoint name for the log line.
 * @param transport - the Remote call promise.
 */
async function unwrap<T>(
  method: string,
  transport: Promise<RemoteResult<BillingResult<T>>>,
): Promise<{ ok: true; value: T } | { ok: false; failure: BillingFailure }> {
  try {
    const envelope = await transport
    if (!envelope.ok) {
      console.error(`[billing] ${method} 传输失败 kind=${envelope.error?.code ?? 'unknown'}`)
      return { ok: false, failure: { reason: 'network' } }
    }
    const result = envelope.value
    if (!result.ok) {
      console.error(`[billing] ${method} 失败 kind=${result.failure.kind}${'message' in result.failure && result.failure.message !== undefined ? ` msg=${result.failure.message}` : ''}`)
      return { ok: false, failure: failureOf(result.failure) }
    }
    return { ok: true, value: result.value }
  } catch (error) {
    console.error(`[billing] ${method} 异常 ${error instanceof Error ? error.message : String(error)}`)
    return { ok: false, failure: { reason: 'network' } }
  }
}

/** Map one server order onto the draft the dialog renders. */
function draftOf(order: ShengyunOrder): OrderDraft {
  const created = Date.parse(order.createTime)
  return {
    orderNo: order.orderNo,
    packageId: order.packageId,
    packageTitle: order.packageTitle,
    payChannel: order.payChannel,
    codeUrl: order.codeUrl,
    amountFen: order.amount,
    points: order.points,
    createdAt: Number.isFinite(created) ? created : 0,
    status: statusOf(order.status, created),
  }
}

/**
 * Project one consume summary onto the stacked chart payload: the legend is
 * the top-level models list (points-descending) and every day's per-model
 * points come from `byModel`, id-joined with a 0 default so day rows that
 * omit a model simply read as no consumption.
 * @param summary - the window's consume summary.
 * @returns the stacked series, one per legend model, oldest day first.
 */
function trendOf(summary: ShengyunConsumeSummary): UsageTrend {
  return {
    series: summary.models.map((model, rosterIndex) => ({
      modelId: model.modelId,
      name: model.model,
      color: seriesColor(rosterIndex),
      points: summary.byModel.map((day) => {
        const cell = day.byModel.find(entry => entry.modelId === model.modelId)
        return { day: day.date, credits: cell === undefined ? 0 : cell.points }
      }),
    })),
  }
}

/**
 * Map the numeric wire status onto the draft lifecycle. Wire enum (backend):
 * 0 待支付, 1 已支付(未到账), 2 已到账, 3 已关闭, 4 已退款 — every value
 * above 1 counts as a successful purchase per the backend contract.
 */
function statusOf(wire: number, createdAt: number): OrderStatus {
  if (wire > 1) return 'paid'
  if (wire === 0) return createdAt > 0 && Date.now() - createdAt >= ORDER_TTL_MS ? 'expired' : 'pending'
  return 'pending'
}

/**
 * Connect both credit settings pages to the mounted controllers.
 * @param phoneLogin - the mounted phone-login Remote face.
 * @param billing - the mounted billing Remote face.
 * @returns the {@link BillingData} the settings pages consume.
 */
export function makeRemoteBillingData(phoneLogin: PhoneLoginDataFace, billing: BillingRemoteFace): BillingData {
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const listener of [...listeners]) listener() }
  return {
    balance: async () => {
      try {
        const envelope = await phoneLogin.balance()
        if (!envelope.ok) {
          console.error('[billing] user.token/balance 传输失败')
          return { ok: false, failure: { reason: 'network' } }
        }
        const result = envelope.value
        if (!result.ok) {
          console.error(`[billing] user.token/balance 失败 reason=${result.reason}`)
          return { ok: false, failure: { reason: result.reason } }
        }
        return {
          ok: true,
          value: {
            points: result.points,
            totalRecharge: result.totalRecharge, totalConsumed: result.totalConsumed,
          },
        }
      } catch (error) {
        console.error(`[billing] user.token/balance 异常 ${error instanceof Error ? error.message : String(error)}`)
        return { ok: false, failure: { reason: 'network' } }
      }
    },
    records: async (page) => {
      try {
        const envelope = await phoneLogin.records(page)
        if (!envelope.ok) {
          console.error('[billing] user.token/records 传输失败')
          return { ok: false, failure: { reason: 'network' } }
        }
        const result = envelope.value
        if (!result.ok) {
          console.error(`[billing] user.token/records 失败 reason=${result.reason}`)
          return { ok: false, failure: { reason: result.reason } }
        }
        return { ok: true, value: { list: result.list.map(mapRecord), page, pageSize: 20, total: result.total } }
      } catch (error) {
        console.error(`[billing] user.token/records 异常 ${error instanceof Error ? error.message : String(error)}`)
        return { ok: false, failure: { reason: 'network' } }
      }
    },
    packageUsage: signal => readPackageUsage(billing, signal),
    pointRecords: async (page) => {
      const result = await unwrap('user.token/pointPackages', billing.pointPackages(page, POINT_RECORDS_PAGE_SIZE))
      if (!result.ok) return { failed: result.failure }
      return {
        list: result.value.list.map(row => ({
          id: row.id,
          title: row.title,
          points: row.points,
          remaining: row.remaining,
          amountFen: row.price > 0 ? row.price : null,
          orderId: row.orderId > 0 ? row.orderId : null,
          expireAt: row.expireTime,
          createdAt: row.createTime,
        })),
        page,
        pageSize: POINT_RECORDS_PAGE_SIZE,
        total: result.value.total,
      }
    },
    packages: async () => {
      const result = await unwrap('package/list', billing.packages())
      if (!result.ok) return { failed: result.failure }
      return result.value.map(row => ({
        id: row.id, title: row.title, points: row.points,
        priceFen: row.price, originalPriceFen: row.originalPrice,
      }))
    },
    payChannels: async () => {
      const result = await unwrap('company.sn/payConfigs', billing.payConfigs())
      if (!result.ok) return { failed: result.failure }
      return result.value.configs.filter(row => row.status === 1).map(row => ({ payChannel: row.payChannel, remark: row.remark }))
    },
    createOrder: async (packageId, payChannel) => {
      const result = await unwrap('order/create', billing.createOrder(packageId, payChannel))
      return result.ok ? draftOf(result.value) : { failed: result.failure }
    },
    queryOrder: async (orderNo) => {
      const result = await unwrap('order/status', billing.orderStatus(orderNo))
      if (!result.ok) return { failed: result.failure }
      const draft = draftOf(result.value)
      if (draft.status === 'paid') notify()
      return draft
    },
    usageOverview: async (start, end) => {
      // Optional remote parameters still occupy positional slots; explicit
      // undefined keeps the mounted face's argument-count check satisfied.
      const result = await unwrap('user.token/consumeSummary', billing.consumeSummary(start, end, undefined, undefined))
      return {
        stats: result.ok
          ? { ok: true, value: { credits: result.value.consumed, tokensIn: result.value.input, tokensOut: result.value.output } }
          : { ok: false, failure: result.failure },
        trend: result.ok ? trendOf(result.value) : { series: [] },
      }
    },
    onRevision: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh: () => { notify() },
  }
}

/** Map one controller ledger row onto the page-facing record. */
function mapRecord(row: PhoneLoginRecordValue): BillingRecord {
  return {
    kind: row.changeType,
    delta: row.changeAmount,
    points: row.points,
    balanceAfter: row.balanceAfter,
    amountFen: null,
    modelId: row.modelId,
    packageId: row.packageId,
    orderId: row.orderId,
    remark: row.remark,
    createdAt: row.createTime,
  }
}

// ---- Fixtures for the mock billing client ----

const DAY_MS = 86_400_000

/** Fixed offers mirroring the live sale list. */
export const FIXED_OFFERS: readonly PackageOffer[] = [
  { id: 4, title: '轻量体验', points: 500, priceFen: 4500, originalPriceFen: 5000 },
  { id: 5, title: '日常使用', points: 1000, priceFen: 8900, originalPriceFen: 10000 },
  { id: 6, title: '高频工作', points: 5000, priceFen: 41900, originalPriceFen: 50000 },
]

/** Fixed channels mirroring the live configs. */
export const FIXED_CHANNELS: readonly PayChannelRow[] = [
  { payChannel: 'wechat', remark: '微信支付' },
  { payChannel: 'alipay', remark: '支付宝' },
]

/** Fixed balance mirroring the product prototype. */
export const FIXED_BALANCE: BillingBalance = { points: 8172, totalRecharge: 8000, totalConsumed: 172 }

const localStamp = (at: number, hm = '10:00'): string => {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hm}`
}

/**
 * Fixed point packages for the usage cards, dates relative to `now`.
 * @param now - epoch milliseconds the relative dates anchor to.
 */
export function fixedPackageUsage(now: number): readonly (PackageUsage & { createdAt: string })[] {
  return [
    { id: 1, title: '1000 积分套餐', points: 1000, remaining: 973, consumed: 27, expireAt: localStamp(now + 8 * DAY_MS) },
    { id: 2, title: '500 积分套餐', points: 500, remaining: 500, consumed: 0, expireAt: localStamp(now + 14 * DAY_MS) },
    { id: 3, title: '5000 积分套餐', points: 5000, remaining: 5000, consumed: 0, expireAt: localStamp(now + 20 * DAY_MS) },
    { id: 4, title: '500 积分套餐', points: 500, remaining: 500, consumed: 0, expireAt: localStamp(now + 26 * DAY_MS) },
    { id: 5, title: '新用户体验礼包', points: 200, remaining: 200, consumed: 0, expireAt: localStamp(now + 32 * DAY_MS) },
    { id: 6, title: '1000 积分套餐', points: 1000, remaining: 1000, consumed: 0, expireAt: localStamp(now + 38 * DAY_MS) },
  ].map((row, index) => ({ ...row, status: 'available', createdAt: localStamp(now - (index + 1) * 2 * DAY_MS) }))
}

/**
 * Fixed ledger rows mirroring the live row semantics, dates relative to `now`.
 * @param now - epoch milliseconds the relative dates anchor to.
 */
export function fixedRecords(now: number): readonly BillingRecord[] {
  const row = (offsetDays: number, kind: BillingRecordKind, delta: number, over: Partial<BillingRecord> = {}): BillingRecord => ({
    kind, delta, points: 0, balanceAfter: FIXED_BALANCE.points, amountFen: null, modelId: null, packageId: null, orderId: null,
    remark: '', createdAt: localStamp(now + offsetDays * DAY_MS), ...over,
  })
  return [
    row(0, 'recharge', 500, { points: 500, amountFen: 4500, orderId: 9001, remark: '500 积分套餐 · 支付宝' }),
    row(-6, 'recharge', 1000, { points: 1000, amountFen: 8900, orderId: 9002, remark: '1000 积分套餐 · 微信支付' }),
    row(-6, 'recharge', 200, { points: 200, amountFen: 0, remark: '系统赠送 · 新用户体验' }),
    row(-6, 'consume', -0.09349, { modelId: 106, remark: '对话 glm-5.3-flashx' }),
    row(-7, 'consume', -0.09147, { modelId: 106, remark: '对话 glm-5.3-flashx' }),
    row(-11, 'recharge', 5000, { points: 5000, amountFen: 41900, orderId: 9003, remark: '5000 积分套餐 · 支付宝' }),
    row(-17, 'recharge', 500, { points: 500, amountFen: 4500, orderId: 9004, remark: '500 积分套餐 · 微信支付' }),
    row(-24, 'recharge', 100, { points: 100, amountFen: 0, remark: '系统赠送 · 活动奖励' }),
    row(-31, 'consume', -0.3254, { modelId: 98, remark: '对话 glm-5.2' }),
    row(-38, 'recharge', 1000, { points: 1000, amountFen: 8900, orderId: 9005, remark: '1000 积分套餐 · 微信支付' }),
    row(-45, 'recharge', 200, { points: 200, amountFen: 0, remark: '系统赠送 · 新用户体验' }),
    row(-52, 'recharge', 5000, { points: 5000, amountFen: 41900, orderId: 9006, remark: '5000 积分套餐 · 支付宝' }),
    row(-66, 'recharge', 300, { points: 300, amountFen: 0, remark: '系统赠送 · 邀请奖励' }),
    row(-80, 'migrate', FIXED_BALANCE.points, { points: FIXED_BALANCE.points, balanceAfter: FIXED_BALANCE.points, packageId: 3, remark: '存量 token 余额迁移 → 积分（永久有效）' }),
  ]
}

/**
 * Fixed usage totals scaled to the trailing window.
 * @param periodDays - trailing window length in days.
 */
export function fixedUsageStats(periodDays: number): UsageStats {
  const ratio = periodDays / 30
  return { credits: 968 * ratio, tokensIn: Math.round(30_420_000 * ratio), tokensOut: Math.round(10_965_000 * ratio) }
}

/** Trend models with the ids the live ledger serves. */
const TREND_MODELS: readonly { id: number; name: string; share: number }[] = [
  { id: 106, name: 'glm-5.3-flashx', share: 0.6 },
  { id: 98, name: 'glm-5.2', share: 0.3 },
  { id: 102, name: 'deepseek-v4-flash', share: 0.1 },
]

/**
 * Deterministic stacked-trend payload over the trailing window; the sequence
 * is a fixed LCG so every render and test sees the same shape.
 * @param periodDays - trailing window length in days.
 * @param now - epoch milliseconds the window anchors to.
 */
export function fixedUsageTrend(periodDays: number, now: number): UsageTrend {
  let state = 42
  const next = (): number => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 4_294_967_296
  }
  const days: { day: string; credits: number }[] = []
  for (let offset = periodDays - 1; offset >= 0; offset -= 1) {
    const date = new Date(now - offset * DAY_MS)
    const pad = (value: number): string => String(value).padStart(2, '0')
    days.push({ day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`, credits: 24 + next() * 16 })
  }
  return {
    series: TREND_MODELS.map((model, index) => ({
      modelId: model.id,
      name: model.name,
      color: seriesColor(index),
      points: days.map((day) => {
        const jitter = model.share + (next() - 0.5) * (index === 0 ? 0.16 : 0.08)
        return { day: day.day, credits: Math.max(0.5, day.credits * jitter) }
      }),
    })),
  }
}

/** A mock order flips to paid this many milliseconds after creation. */
export const MOCK_PAY_DELAY_MS = 1_500

/**
 * Build the fully fixed seam: every surface serves deterministic values, the
 * purchase flow settles after {@link MOCK_PAY_DELAY_MS}, and the revision
 * broadcast fires on the paid transition. Component and contract tests run
 * against this implementation unchanged.
 * @param now - epoch clock the fixed dates and the payment delay read.
 * @returns the {@link BillingData} the settings pages consume.
 */
export function makeMockBillingData(now: () => number = Date.now): BillingData {
  const created = new Map<string, { draft: OrderDraft; createdAt: number }>()
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const listener of [...listeners]) listener() }
  const pageSize = 20
  return {
    balance: async () => ({ ok: true, value: FIXED_BALANCE }),
    records: async (page) => {
      const rows = fixedRecords(now())
      const start = (page - 1) * pageSize
      const list = rows.slice(start, start + pageSize)
      if (list.length === 0) return { ok: false, failure: { reason: 'network' } }
      return { ok: true, value: { list, page, pageSize, total: rows.length } }
    },
    packageUsage: async () => sortUsageByExpiry(fixedPackageUsage(now())),
    pointRecords: async (page) => {
      const rows = fixedPackageUsage(now())
      const start = (page - 1) * POINT_RECORDS_PAGE_SIZE
      const list = rows.slice(start, start + POINT_RECORDS_PAGE_SIZE).map(row => ({
        id: row.id, title: row.title, points: row.points, remaining: row.remaining,
        amountFen: null, orderId: null, expireAt: row.expireAt, createdAt: row.createdAt,
      }))
      if (list.length === 0) return { failed: { reason: 'network' } }
      return { list, page, pageSize: POINT_RECORDS_PAGE_SIZE, total: rows.length }
    },
    packages: async () => FIXED_OFFERS,
    payChannels: async () => FIXED_CHANNELS,
    createOrder: async (packageId, payChannel) => {
      const offer = FIXED_OFFERS.find(row => row.id === packageId)
      if (offer === undefined) return { failed: { reason: 'rejected', message: `unknown package ${String(packageId)}` } }
      const at = now()
      const draft: OrderDraft = {
        orderNo: `DEMO${String(at).slice(-6)}`,
        packageId: offer.id,
        packageTitle: offer.title,
        payChannel,
        codeUrl: 'weixin://wxpay/bizpayurl?pr=demo',
        amountFen: offer.priceFen,
        points: offer.points,
        createdAt: at,
        status: 'pending',
      }
      created.set(draft.orderNo, { draft, createdAt: at })
      return draft
    },
    queryOrder: async (orderNo) => {
      const entry = created.get(orderNo)
      if (entry === undefined) return { failed: { reason: 'rejected', message: `unknown order ${orderNo}` } }
      if (now() - entry.createdAt >= MOCK_PAY_DELAY_MS) {
        notify()
        return { ...entry.draft, status: 'paid' }
      }
      return entry.draft
    },
    usageOverview: async (start, end) => {
      const days = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1)
      return { stats: { ok: true, value: fixedUsageStats(days) }, trend: fixedUsageTrend(days, now()) }
    },
    onRevision: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh: () => { notify() },
  }
}
