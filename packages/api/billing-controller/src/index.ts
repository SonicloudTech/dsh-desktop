/**
 * Host billing Remote owner: payment channels, credit packages, the
 * point-package ledger, and the recharge-order lifecycle over the generated
 * `billing` namespace for the credits settings surface.
 * @module @deepseek-ai/dsh-api-billing-controller
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-billing'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  BillingResult, ShengyunConsumeSummary, ShengyunOrder, ShengyunPackageRow,
  ShengyunPayConfigs, ShengyunPointPackagesPage, ShengyunUsagePage,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host billing Remote namespace owner. */
    billingController: BillingController
  }
}

/** Host service backing the generated `ctx.remote.billing` namespace. */
export class BillingController extends TypertRemoteService {
  static inject = ['billing', 'typert']

  static Config = z.object({})

  /**
   * @param ctx - Host context carrying the active billing service.
   * @param config - deployment policy (none today; the shape keeps the loader contract).
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'billingController', { namespace: 'billing' })
    void config
  }

  /**
   * Read the channel's payment channels.
   * @returns the enabled channels, or the classified failure.
   */
  @Remote
  payConfigs(): Promise<BillingResult<ShengyunPayConfigs>> {
    return this.ctx.billing.payConfigs()
  }

  /**
   * Read the purchasable credit packages, sale rows only.
   * @returns the package rows, or the classified failure.
   */
  @Remote
  packages(): Promise<BillingResult<readonly ShengyunPackageRow[]>> {
    return this.ctx.billing.packages()
  }

  /**
   * Read one page of the account's live point packages.
   * @param page - 1-based page number.
   * @param pageSize - rows per page.
   * @returns the page, or the classified failure.
   */
  @Remote
  pointPackages(page: number, pageSize: number): Promise<BillingResult<ShengyunPointPackagesPage>> {
    return this.ctx.billing.pointPackages(page, pageSize)
  }

  /**
   * Read the consume aggregates over one inclusive day window.
   * @param start - first day, YYYY-MM-DD (local calendar day).
   * @param end - last day, YYYY-MM-DD (local calendar day).
   * @param model - optional fuzzy model-name keyword narrowing the window.
   * @param modelIds - optional exact model ids narrowing the window.
   * @returns the window's totals, per-model aggregates, and daily stacked series, or the failure.
   */
  @Remote
  consumeSummary(start: string, end: string, model?: string, modelIds?: readonly number[]): Promise<BillingResult<ShengyunConsumeSummary>> {
    return this.ctx.billing.consumeSummary(start, end, model, modelIds)
  }

  /**
   * Read the account's point-package usage page with its summary totals.
   * @param page - 1-based page number.
   * @param pageSize - rows per page.
   * @returns the usage page, or the classified failure.
   */
  @Remote
  usage(page: number, pageSize: number): Promise<BillingResult<ShengyunUsagePage>> {
    return this.ctx.billing.usage(page, pageSize)
  }

  /**
   * Create one recharge order for a package and channel.
   * @param packageId - the package row id.
   * @param payChannel - the channel key from payConfigs.
   * @returns the created order with its payment payload, or the classified failure.
   */
  @Remote
  createOrder(packageId: number, payChannel: string): Promise<BillingResult<ShengyunOrder>> {
    return this.ctx.billing.createOrder(packageId, payChannel)
  }

  /**
   * Read one order's payment status.
   * @param orderNo - the order identifier.
   * @returns the order, or the classified failure.
   */
  @Remote
  orderStatus(orderNo: string): Promise<BillingResult<ShengyunOrder>> {
    return this.ctx.billing.orderStatus(orderNo)
  }
}

/** Deployment policy (none today). */
export interface Config {}

export default BillingController
