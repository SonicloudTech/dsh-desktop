/** Browser face of the `billing` Remote namespace: wire types the credits settings surface renders. */
/**
 * @module @deepseek-ai/dsh-api-billing-controller/client
 */

export type {
  ShengyunOrder, ShengyunPackageRow, ShengyunPayConfig, ShengyunPayConfigs,
  ShengyunPointPackage, ShengyunPointPackagesPage,
  BillingFailure, BillingResult,
} from '../types.ts'

/** Browser activation marker; the namespace mounts from its consumers. */
export function apply(): void {}
