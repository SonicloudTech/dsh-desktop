/**
 * Billing service: payment channels, credit packages, the point-package
 * ledger, and the recharge-order lifecycle over the live phone-login session.
 * The token and its embedded SN come from the login service; every endpoint
 * call reuses the shared Shengyun envelope through the login client.
 *
 * @module @deepseek-ai/dsh-billing
 */
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-phone-login'
import { SHENGYUN_COMPANY_ID, SHENGYUN_PRODUCTION_ORIGIN, shengyunLangOf } from '@deepseek-ai/dsh-phone-login'
import { ShengyunClient } from '@deepseek-ai/dsh-phone-login/http'
import {
  fetchConsumeSummary, fetchOrderStatus, fetchPackages, fetchPayConfigs,
  fetchPointPackages, fetchUsage, postCreateOrder,
} from './http.ts'
import type {
  ShengyunConsumeSummary, ShengyunOrder, ShengyunPackageRow, ShengyunPayConfigs, ShengyunPointPackagesPage, ShengyunUsagePage,
} from './http.ts'

export type {
  ShengyunConsumeModel, ShengyunConsumeSummary, ShengyunOrder, ShengyunPackageRow, ShengyunPayConfig, ShengyunPayConfigs,
  ShengyunPointPackage, ShengyunPointPackagesPage,
  ShengyunUsageRow, ShengyunUsageSummary, ShengyunUsagePage,
} from './http.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'billing'

/** Services required by this plugin. */
export const inject = ['phoneLogin']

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

/** Deployment policy for the billing surface. */
export interface Config {
  /** Shengyun user-backend origin, no trailing slash. */
  baseURL: string
  /** Channel (company) id every request carries as `company-id`. */
  companyId: string
}

export const Config = z.object({
  baseURL: z.string().default(SHENGYUN_PRODUCTION_ORIGIN).description('声云用户端接口 origin（不带尾斜杠）；缺省生产环境，测试环境由打包注入'),
  companyId: z.string().default(SHENGYUN_COMPANY_ID).description('声云渠道ID（company-id 请求头，与 phone-login 同值）'),
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Billing reads over the live phone-login session. */
    billing: BillingService
  }
}

/**
 * Resolve the login token for a billing call; the purchase endpoints take
 * their device SN as an explicit argument from the caller, never from the
 * token (logins since the phoneLogin sn-parameter removal carry none).
 * @param token - the live login token; undefined while signed out.
 * @returns the token, or the no-session failure.
 */
export function tokenOf(token: string | undefined): BillingResult<string> {
  if (token === undefined) return { ok: false, failure: { kind: 'no-session' } }
  return { ok: true, value: token }
}

/**
 * Host billing service: resolves the session token once per call, then
 * delegates to the shared-envelope endpoint functions.
 */
export class BillingService extends Service {
  static Config = Config

  private readonly client: ShengyunClient

  /**
   * @param ctx - plugin context owning the service lifetime.
   * @param config - validated deployment configuration.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'billing')
    this.client = new ShengyunClient({
      baseURL: config.baseURL, companyId: config.companyId, lang: () => shengyunLangOf(ctx),
      now: Date.now, fetch: globalThis.fetch,
    })
  }

  /** Run one endpoint call under the shared failure classification. */
  private async run<T>(token: string, call: (client: ShengyunClient, token: string) => Promise<{ ok: true; value: T } | { ok: false; failure: { kind: 'network' } | { kind: 'token-expired' } | { kind: 'rejected'; message: string; errorCode?: number } }>): Promise<BillingResult<T>> {
    const result = await call(this.client, token)
    if (result.ok) return result
    if (result.failure.kind === 'token-expired') return { ok: false, failure: { kind: 'expired' } }
    if (result.failure.kind === 'network') return { ok: false, failure: { kind: 'network' } }
    return { ok: false, failure: { kind: 'rejected', message: result.failure.message } }
  }

  /** Read the channel's payment channels. */
  payConfigs(): Promise<BillingResult<ShengyunPayConfigs>> {
    return this.withToken(token => this.run(token, (client, t) => fetchPayConfigs(client, t)))
  }

  /** Read the purchasable credit packages, sale rows only. */
  packages(): Promise<BillingResult<readonly ShengyunPackageRow[]>> {
    return this.withToken(token => this.run(token, (client, t) => fetchPackages(client, t)))
  }

  /** Read one page of the account's live point packages. */
  pointPackages(page: number, pageSize: number): Promise<BillingResult<ShengyunPointPackagesPage>> {
    return this.withToken(token => this.run(token, (client, t) => fetchPointPackages(client, t, page, pageSize)))
  }

  /** Read the account's point-package usage page with its summary totals. */
  usage(page: number, pageSize: number): Promise<BillingResult<ShengyunUsagePage>> {
    return this.withToken(token => this.run(token, (client, t) => fetchUsage(client, t, page, pageSize)))
  }

  /** Read the consume aggregates over one inclusive day window, optionally narrowed by model. */
  consumeSummary(start: string, end: string, model?: string, modelIds?: readonly number[]): Promise<BillingResult<ShengyunConsumeSummary>> {
    return this.withToken(token => this.run(token, (client, t) => fetchConsumeSummary(client, t, start, end, model, modelIds)))
  }

  /**
   * Create one recharge order for a package and channel.
   * @param packageId - the package row id.
   * @param payChannel - the channel key from payConfigs.
   */
  createOrder(packageId: number, payChannel: string): Promise<BillingResult<ShengyunOrder>> {
    return this.withToken(token => this.run(token, (client, t) => postCreateOrder(client, t, packageId, payChannel)))
  }

  /** Read one order's payment status. */
  orderStatus(orderNo: string): Promise<BillingResult<ShengyunOrder>> {
    return this.withToken(token => this.run(token, (client, t) => fetchOrderStatus(client, t, orderNo)))
  }

  /** Resolve the token, then run the call; purchase endpoints carry their device SN as an explicit argument. */
  private async withToken<T>(call: (token: string) => Promise<BillingResult<T>>): Promise<BillingResult<T>> {
    const resolved = tokenOf(await this.ctx.phoneLogin.accessToken())
    if (!resolved.ok) return resolved
    return call(resolved.value)
  }
}

/**
 * Register the billing service.
 * @param ctx - plugin context owning the service lifetime.
 * @param config - validated deployment configuration.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.billing = new BillingService(ctx, config)
}
