/** Wire types the generated `billing` Remote namespace carries to the settings surface. */

/**
 * Why one billing read failed; the purchase surface maps each kind onto
 * distinct copy.
 */
export type BillingFailure =
  | { readonly kind: 'no-session' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'network' }
  | { readonly kind: 'rejected'; readonly message: string }

/** One endpoint outcome: the typed payload or the classified failure. */
export type BillingResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: BillingFailure }

/** One payment channel the SN's company configured. */
export interface ShengyunPayConfig {
  readonly payChannel: string
  readonly remark: string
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
  readonly price: number
  readonly originalPrice: number
  readonly points: number
  readonly status: number
}

/** One live point package of the account (usage cards, point records). */
export interface ShengyunPointPackage {
  readonly id: number
  readonly title: string
  readonly points: number
  readonly remaining: number
  readonly consumed: number
  readonly expireTime: string | null
  readonly expired: boolean
  readonly source: string
  readonly createTime: string
  readonly orderId: number
  readonly price: number
  readonly originalPrice: number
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
  readonly codeUrl: string
  readonly amount: number
  readonly originalPrice: number
  readonly points: number
  readonly status: number
  readonly paidTime: string | null
  readonly createTime: string
}
