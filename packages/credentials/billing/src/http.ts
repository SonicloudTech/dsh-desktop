/**
 * Billing wire types and endpoint calls over the shared Shengyun envelope:
 * payment-channel configs, credit packages, the point-package ledger, and the
 * recharge-order lifecycle. Every call reuses the login client's
 * {@link ShengyunClient.request} so the code/4001/error_code classification
 * stays identical to the login surface.
 *
 * @module @deepseek-ai/dsh-billing/http
 */
import { ShengyunClient, type ShengyunResult } from '@deepseek-ai/dsh-phone-login/http'

/** One payment channel the SN's company configured. */
export interface ShengyunPayConfig {
  /** Channel key, e.g. `wechat` / `alipay` / `paypal`. */
  readonly payChannel: string
  /** Channel display note, e.g. `声云智能科技-支付宝`. */
  readonly remark: string
  /** 1 = enabled; anything else stays off the purchase surface. */
  readonly status: number
}

/** The payConfigs response body. */
export interface ShengyunPayConfigs {
  readonly configs: readonly ShengyunPayConfig[]
  readonly fallback: boolean
}

/** One purchasable credit package row. */
export interface ShengyunPackageRow {
  readonly id: number
  readonly title: string
  /** Current price in fen. */
  readonly price: number
  /** List price in fen; the ratio drives the discount label. */
  readonly originalPrice: number
  /** Whole points the package grants. */
  readonly points: number
  /** 1 = on sale. */
  readonly status: number
}

/** One live point package of the account (the usage cards). */
export interface ShengyunPointPackage {
  readonly id: number
  readonly title: string
  readonly points: number
  readonly remaining: number
  readonly consumed: number
  /** ISO time; null = no expiry (permanent). */
  readonly expireTime: string | null
  readonly expired: boolean
  /** Origin tag, e.g. `migrate` / `gift` / a purchase. */
  readonly source: string
  /** When the package landed on the account, server-stamped. */
  readonly createTime: string
  /** Owning order id, 0 when the package did not come from an order. */
  readonly orderId: number
  /** Paid yuan amount in fen; 0 while the backend leaves it unset (gift/migrate). */
  readonly price: number
  readonly originalPrice: number
}

/** One display-ready package row the usage endpoint serves. */
export interface ShengyunUsageRow {
  readonly id: number
  /** Composed display name, e.g. `系统赠送 · 新用户体验`. */
  readonly name: string
  readonly title: string
  readonly source: string
  readonly points: number
  readonly remaining: number
  readonly consumed: number
  /** Share already consumed, percent. */
  readonly consumedPercent: number
  readonly exhausted: boolean
  readonly expired: boolean
  readonly permanent: boolean
  /** ISO time; null = permanent. */
  readonly expireTime: string | null
  /** Server-rendered expiry copy, empty while permanent. */
  readonly expireTimeText: string
  readonly createTime: string
  readonly orderId: number
  readonly priceYuan: number
  readonly originalPriceYuan: number
}

/** One model's aggregate over the queried window. */
export interface ShengyunConsumeModel {
  readonly modelId: number
  readonly model: string
  readonly points: number
  readonly tokens: number
  readonly count: number
  /** Share of the window's points, percent. */
  readonly percent: number
}

/** The consume summary an arbitrary day window answers. */
export interface ShengyunConsumeSummary {
  /** Per-model aggregates, points-descending; the legend and filter source. */
  readonly models: readonly ShengyunConsumeModel[]
  /** Daily stacked series over the window; zero-filled days, order matches models. */
  readonly byModel: readonly ShengyunConsumeDay[]
  /** Whole points consumed in the window. */
  readonly consumed: number
  /** Token totals in the window. */
  readonly input: number
  readonly output: number
  readonly total: number
  /** Server-echoed window bounds. */
  readonly start: string
  readonly end: string
}

/** One model's aggregate over the queried window (the legend source). */
export interface ShengyunConsumeModel {
  readonly modelId: number
  readonly model: string
  readonly points: number
  readonly tokens: number
  readonly count: number
  /** Share of the window's points, percent. */
  readonly percent: number
}

/** One day's stacked consumption over the window. */
export interface ShengyunConsumeDay {
  /** Calendar day, `YYYY-MM-DD`. */
  readonly date: string
  /** The day's whole-points total across every model. */
  readonly points: number
  /** Per-model consumption, zero-filled, same set and order as the top-level models. */
  readonly byModel: readonly { readonly modelId: number; readonly model: string; readonly points: number }[]
}

/** Totals the usage page carries beside its rows. */
export interface ShengyunUsageSummary {
  readonly packageCount: number
  readonly totalConsumed: number
  readonly totalRecharge: number
  readonly validPoints: number
  readonly validTokens: number
}

/** One usage page: rows plus the account totals. */
export interface ShengyunUsagePage {
  readonly list: readonly ShengyunUsageRow[]
  readonly summary: ShengyunUsageSummary
}

/** One page of point packages. */
export interface ShengyunPointPackagesPage {
  readonly list: readonly ShengyunPointPackage[]
  readonly total: number
}

/** One recharge order as create/status/list serve it. */
export interface ShengyunOrder {
  readonly orderNo: string
  readonly packageId: number
  readonly packageTitle: string
  readonly payChannel: string
  /** Payment payload: `weixin://…` for WeChat, a link for others. */
  readonly codeUrl: string
  readonly amount: number
  readonly originalPrice: number
  readonly points: number
  /** 0 = pending payment; 1 = paid; other values are terminal. */
  readonly status: number
  /** ISO time of payment, null while pending. */
  readonly paidTime: string | null
  /** Server-formatted creation time. */
  readonly createTime: string
}

/** @returns a string field or undefined, never coercing. */
const stringOr = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
/** @returns a finite number field or undefined, never coercing. */
const numberOr = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)

/** Shape one payConfigs row. */
function payConfigOf(row: Record<string, unknown>): ShengyunPayConfig {
  return {
    payChannel: stringOr(row.payChannel) ?? '',
    remark: stringOr(row.remark) ?? '',
    status: numberOr(row.status) ?? 0,
  }
}

/** Shape one package row, validating the fields the surface renders. */
function packageOf(row: Record<string, unknown>, message: (why: string) => string): ShengyunResult<ShengyunPackageRow> {
  const id = numberOr(row.id)
  const title = stringOr(row.title)
  const price = numberOr(row.price)
  const originalPrice = numberOr(row.originalPrice)
  const points = numberOr(row.points)
  if (id === undefined || title === undefined || price === undefined || originalPrice === undefined || points === undefined) {
    return { ok: false, failure: { kind: 'rejected', message: message('package row missing id/title/price/originalPrice/points') } }
  }
  return { ok: true, value: { id, title, price, originalPrice, points, status: numberOr(row.status) ?? 1 } }
}

/** Shape one point-package row, validating the usage-card fields. */
function pointPackageOf(row: Record<string, unknown>, message: (why: string) => string): ShengyunResult<ShengyunPointPackage> {
  const id = numberOr(row.id)
  const title = stringOr(row.title)
  const points = numberOr(row.points)
  const remaining = numberOr(row.remaining)
  if (id === undefined || title === undefined || points === undefined || remaining === undefined) {
    return { ok: false, failure: { kind: 'rejected', message: message('point package row missing id/title/points/remaining') } }
  }
  const expireTime = stringOr(row.expireTime)
  return {
    ok: true,
    value: {
      id, title, points, remaining,
      consumed: numberOr(row.consumed) ?? 0,
      expireTime: expireTime === undefined || expireTime === '' ? null : expireTime,
      expired: row.expired === true,
      source: stringOr(row.source) ?? '',
      createTime: stringOr(row.createTime) ?? '',
      orderId: numberOr(row.orderId) ?? 0,
      price: numberOr(row.price) ?? 0,
      originalPrice: numberOr(row.originalPrice) ?? 0,
    },
  }
}


/** Parse `data` as a record array, rejecting anything else. */
function rowsOf(data: unknown, message: (why: string) => string): ShengyunResult<readonly Record<string, unknown>[]> {
  if (!Array.isArray(data)) return { ok: false, failure: { kind: 'rejected', message: message('response data is not a list') } }
  for (const row of data) {
    if (typeof row !== 'object' || row === null) {
      return { ok: false, failure: { kind: 'rejected', message: message('list row is not an object') } }
    }
  }
  return { ok: true, value: data as readonly Record<string, unknown>[] }
}

/** Parse `data` as `{list, total}`. */
function pageOf(data: unknown, message: (why: string) => string): ShengyunResult<{ list: readonly Record<string, unknown>[]; total: number }> {
  const record = data as Record<string, unknown>
  if (typeof record !== 'object' || record === null || !Array.isArray(record.list)) {
    return { ok: false, failure: { kind: 'rejected', message: message('response missing list') } }
  }
  return { ok: true, value: { list: record.list as readonly Record<string, unknown>[], total: numberOr(record.total) ?? 0 } }
}

/**
 * Read the SN the payConfigs and order endpoints require from the login token
 * payload (`mouse_<base64url>.sig` carries `{id, sn, …}`).
 * @param token - the live session token.
 * @returns the SN, or undefined when absent or undecodable.
 */
export function decodeSnFromToken(token: string): string | undefined {
  const stripped = token.startsWith('mouse_') ? token.slice('mouse_'.length) : token
  const payload = stripped.split('.')[0]
  if (payload === undefined || payload === '') return undefined
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
    const sn = stringOr(decoded.sn)
    return sn === undefined || sn === '' ? undefined : sn
  } catch {
    return undefined
  }
}

/** Failure copy naming the endpoint, shared by every parser here. */
const why = (endpoint: string) => (reason: string): string => `${endpoint}: ${reason}`

/**
 * Render the envelope's server timestamp as the ISO stamp order rows carry.
 * @param seconds - envelope `time`, epoch seconds; 0 falls back to the epoch.
 */
function stampOf(seconds: number): string {
  return new Date(seconds * 1_000).toISOString()
}

/**
 * Read the SN's company payment channels.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 */
export async function fetchPayConfigs(client: ShengyunClient, token: string): Promise<ShengyunResult<ShengyunPayConfigs>> {
  const message = why('payConfigs')
  return client.request<ShengyunPayConfigs>('POST', 'api/company.sn/payConfigs', JSON.stringify({}), token, (data) => {
    const record = data as Record<string, unknown>
    if (typeof record !== 'object' || record === null || !Array.isArray(record.configs)) {
      return { ok: false, failure: { kind: 'rejected', message: message('response missing configs') } }
    }
    return {
      ok: true,
      value: {
        configs: (record.configs as readonly unknown[]).map(row =>
          payConfigOf(typeof row === 'object' && row !== null ? row as Record<string, unknown> : {})),
        fallback: record.fallback === true,
      },
    }
  })
}

/**
 * Read the purchasable credit packages, sale rows only.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 */
export async function fetchPackages(client: ShengyunClient, token: string): Promise<ShengyunResult<readonly ShengyunPackageRow[]>> {
  const message = why('package/list')
  return client.request<readonly ShengyunPackageRow[]>('GET', 'api/package/list', undefined, token, (data) => {
    const rows = rowsOf((data as Record<string, unknown>).list, message)
    if (!rows.ok) return rows
    const out: ShengyunPackageRow[] = []
    for (const row of rows.value) {
      const parsed = packageOf(row, message)
      if (!parsed.ok) return parsed
      if (parsed.value.status === 1) out.push(parsed.value)
    }
    return { ok: true, value: out }
  })
}


/**
 * Read the account's consume aggregates over one inclusive day window. The
 * backend reads the dates as UTC+8 calendar days; callers pass local calendar
 * days. The summary is window-aggregated: no per-day series ships today.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param start - first day, YYYY-MM-DD.
 * @param end - last day, YYYY-MM-DD.
 */
export async function fetchConsumeSummary(client: ShengyunClient, token: string, start: string, end: string, model?: string, modelIds?: readonly number[]): Promise<ShengyunResult<ShengyunConsumeSummary>> {
  const message = why('consumeSummary')
  const modelQuery = model === undefined || model === '' ? '' : `&model=${encodeURIComponent(model)}`
  const idsQuery = modelIds === undefined || modelIds.length === 0 ? '' : `&modelIds=${encodeURIComponent(modelIds.join(','))}`
  return client.request<ShengyunConsumeSummary>('GET', `api/user.token/consumeSummary?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}${modelQuery}${idsQuery}`, undefined, token, (data) => {
    const record = data as Record<string, unknown>
    if (typeof record !== 'object' || record === null) {
      return { ok: false, failure: { kind: 'rejected', message: message('response is not an object') } }
    }
    const points = typeof record.points === 'object' && record.points !== null ? record.points as Record<string, unknown> : undefined
    const tokens = typeof record.tokens === 'object' && record.tokens !== null ? record.tokens as Record<string, unknown> : undefined
    if (points === undefined || tokens === undefined) {
      return { ok: false, failure: { kind: 'rejected', message: message('response missing points/tokens') } }
    }
    const models: ShengyunConsumeModel[] = []
    for (const row of Array.isArray(record.models) ? record.models : []) {
      const entry = typeof row === 'object' && row !== null ? row as Record<string, unknown> : {}
      models.push({
        modelId: numberOr(entry.modelId) ?? 0,
        model: stringOr(entry.model) ?? '',
        points: numberOr(entry.points) ?? 0,
        tokens: numberOr(entry.tokens) ?? 0,
        count: numberOr(entry.count) ?? 0,
        percent: numberOr(entry.percent) ?? 0,
      })
    }
    const days: ShengyunConsumeDay[] = []
    for (const row of Array.isArray(record.byModel) ? record.byModel : []) {
      const entry = typeof row === 'object' && row !== null ? row as Record<string, unknown> : {}
      const date = stringOr(entry.date) ?? ''
      if (date === '') continue
      const perModel: { modelId: number; model: string; points: number }[] = []
      for (const cell of Array.isArray(entry.byModel) ? entry.byModel : []) {
        const item = typeof cell === 'object' && cell !== null ? cell as Record<string, unknown> : {}
        perModel.push({ modelId: numberOr(item.modelId) ?? 0, model: stringOr(item.model) ?? '', points: numberOr(item.points) ?? 0 })
      }
      days.push({ date, points: numberOr(entry.points) ?? 0, byModel: perModel })
    }
    return {
      ok: true,
      value: {
        models,
        byModel: days,
        consumed: numberOr(points.consumed) ?? 0,
        input: numberOr(tokens.input) ?? 0,
        output: numberOr(tokens.output) ?? 0,
        total: numberOr(tokens.total) ?? 0,
        start: stringOr(record.start) ?? '',
        end: stringOr(record.end) ?? '',
      },
    }
  })
}

/**
 * Read the account's point-package usage page: display-ready rows plus the
 * summary totals the packages page shows.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param page - 1-based page number.
 * @param pageSize - rows per page.
 */
export async function fetchUsage(client: ShengyunClient, token: string, page: number, pageSize: number): Promise<ShengyunResult<ShengyunUsagePage>> {
  const message = why('usage')
  return client.request<ShengyunUsagePage>('GET', `api/user.token/usage?page=${String(page)}&pageSize=${String(pageSize)}`, undefined, token, (data) => {
    const record = data as Record<string, unknown>
    if (typeof record !== 'object' || record === null || !Array.isArray(record.list)) {
      return { ok: false, failure: { kind: 'rejected', message: message('response missing list') } }
    }
    const out: ShengyunUsageRow[] = []
    for (const row of record.list) {
      const parsed = pointPackageOf(typeof row === 'object' && row !== null ? row as Record<string, unknown> : {}, message)
      if (!parsed.ok) return parsed
      const extra = row as Record<string, unknown>
      out.push({
        ...parsed.value,
        name: stringOr(extra.name) ?? parsed.value.title,
        consumedPercent: numberOr(extra.consumedPercent) ?? 0,
        exhausted: extra.exhausted === true,
        permanent: extra.permanent === true,
        expireTimeText: stringOr(extra.expireTimeText) ?? '',
        priceYuan: numberOr(extra.priceYuan) ?? 0,
        originalPriceYuan: numberOr(extra.originalPriceYuan) ?? 0,
      })
    }
    const summary = typeof record.summary === 'object' && record.summary !== null ? record.summary as Record<string, unknown> : {}
    return {
      ok: true,
      value: {
        list: out,
        summary: {
          packageCount: numberOr(summary.packageCount) ?? 0,
          totalConsumed: numberOr(summary.totalConsumed) ?? 0,
          totalRecharge: numberOr(summary.totalRecharge) ?? 0,
          validPoints: numberOr(summary.validPoints) ?? 0,
          validTokens: numberOr(summary.validTokens) ?? 0,
        },
      },
    }
  })
}

/**
 * Read one page of the account's live point packages.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param page - 1-based page number.
 */
export async function fetchPointPackages(client: ShengyunClient, token: string, page: number, pageSize: number): Promise<ShengyunResult<ShengyunPointPackagesPage>> {
  const message = why('pointPackages')
  return client.request<ShengyunPointPackagesPage>('GET', `api/user.token/pointPackages?page=${String(page)}&pageSize=${String(pageSize)}`, undefined, token, (data) => {
    const page0 = pageOf(data, message)
    if (!page0.ok) return page0
    const out: ShengyunPointPackage[] = []
    for (const row of page0.value.list) {
      const parsed = pointPackageOf(row, message)
      if (!parsed.ok) return parsed
      out.push(parsed.value)
    }
    return { ok: true, value: { list: out, total: page0.value.total } }
  })
}

/**
 * Create one recharge order for a package and channel.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param packageId - the package row id.
 * @param payChannel - the channel key from payConfigs.
 */
export async function postCreateOrder(client: ShengyunClient, token: string, packageId: number, payChannel: string): Promise<ShengyunResult<ShengyunOrder>> {
  const message = why('order/create')
  return client.request<ShengyunOrder>('POST', 'api/order/create', JSON.stringify({ packageId, payChannel }), token, (data, envelope) => {
    const record = data as Record<string, unknown>
    if (typeof record !== 'object' || record === null) {
      return { ok: false, failure: { kind: 'rejected', message: message('response is not an object') } }
    }
    // The create row carries no createTime or packageId: the envelope stamp
    // and the request arguments own them. WeChat answers its payment payload
    // as `codeUrl`; Alipay answers `qrCode` (a qr.alipay.com link) — either
    // renders as a scannable QR.
    const orderNo = stringOr(record.orderNo)
    const codeUrl = stringOr(record.codeUrl) ?? stringOr(record.qrCode) ?? stringOr(record.payUrl)
    if (orderNo === undefined || codeUrl === undefined) {
      return { ok: false, failure: { kind: 'rejected', message: message('response missing orderNo/codeUrl') } }
    }
    return {
      ok: true,
      value: {
        orderNo,
        packageId,
        packageTitle: stringOr(record.packageTitle) ?? '',
        payChannel: stringOr(record.payChannel) ?? payChannel,
        codeUrl,
        amount: numberOr(record.amount) ?? 0,
        originalPrice: numberOr(record.originalPrice) ?? 0,
        points: numberOr(record.points) ?? 0,
        status: numberOr(record.status) ?? -1,
        paidTime: null,
        createTime: stampOf(envelope.time),
      },
    }
  })
}

/**
 * Read one order's payment status.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param orderNo - the order identifier.
 */
export async function fetchOrderStatus(client: ShengyunClient, token: string, orderNo: string): Promise<ShengyunResult<ShengyunOrder>> {
  const message = why('order/status')
  return client.request<ShengyunOrder>('GET', `api/order/status?orderNo=${encodeURIComponent(orderNo)}`, undefined, token, (data, envelope) => {
    const record = data as Record<string, unknown>
    if (typeof record !== 'object' || record === null) {
      return { ok: false, failure: { kind: 'rejected', message: message('response is not an object') } }
    }
    // The status row reports payment state only; the create draft the client
    // already holds owns the QR payload and package identity.
    const wireOrderNo = stringOr(record.orderNo)
    const wireStatus = numberOr(record.status)
    if (wireOrderNo === undefined || wireStatus === undefined) {
      return { ok: false, failure: { kind: 'rejected', message: message('response missing orderNo/status') } }
    }
    return {
      ok: true,
      value: {
        orderNo: wireOrderNo,
        packageId: 0,
        packageTitle: '',
        payChannel: stringOr(record.payChannel) ?? '',
        codeUrl: '',
        amount: numberOr(record.amount) ?? 0,
        originalPrice: 0,
        points: numberOr(record.points) ?? 0,
        status: wireStatus,
        paidTime: stringOr(record.paidTime) ?? null,
        createTime: stampOf(envelope.time),
      },
    }
  })
}
