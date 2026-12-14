/**
 * Billing service: payment channels, credit packages, the point-package
 * ledger, and the recharge-order lifecycle over the live phone-login session.
 * The token and its embedded SN come from the login service; every endpoint
 * call reuses the shared Shengyun envelope through the login client.
 *
 * @module @deepseek-ai/dsh-billing
 */
import { Context, Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { ShengyunOrder, ShengyunPackageRow, ShengyunPayConfigs, ShengyunPointPackagesPage, ShengyunOrdersPage } from './http.ts';
export type { ShengyunOrder, ShengyunPackageRow, ShengyunPayConfig, ShengyunPayConfigs, ShengyunPointPackage, ShengyunPointPackagesPage, ShengyunOrdersPage, } from './http.ts';
/** Cordis plugin name used by loader diagnostics. */
export declare const name = "billing";
/** Services required by this plugin. */
export declare const inject: string[];
/** Why one billing read failed; the purchase surface maps each kind onto distinct copy. */
export type BillingFailure = {
    readonly kind: 'no-session';
} | {
    readonly kind: 'expired';
} | {
    readonly kind: 'network';
} | {
    readonly kind: 'rejected';
    readonly message: string;
};
/** One endpoint outcome: the typed payload or the classified failure. */
export type BillingResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly failure: BillingFailure;
};
/** Deployment policy for the billing surface. */
export interface Config {
    /** Shengyun user-backend origin, no trailing slash. */
    baseURL: string;
}
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    baseURL: z<string, string, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    baseURL: z<string, string, "defined">;
}>>, "plain">;
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Billing reads over the live phone-login session. */
        billing: BillingService;
    }
}
/**
 * Host billing service: resolves the session token and SN once per call, then
 * delegates to the shared-envelope endpoint functions.
 */
export declare class BillingService extends Service {
    static Config: z<Schemastery.ObjectS<NoInfer<{
        baseURL: z<string, string, "defined">;
    }>>, Schemastery.ObjectT<NoInfer<{
        baseURL: z<string, string, "defined">;
    }>>, "plain">;
    private readonly client;
    /**
     * @param ctx - plugin context owning the service lifetime.
     * @param config - validated deployment configuration.
     */
    constructor(ctx: Context, config: Config);
    /** The session token and SN, or the no-session failure. */
    private session;
    /** Run one endpoint call under the shared failure classification. */
    private run;
    /** Read the SN's company payment channels. */
    payConfigs(): Promise<BillingResult<ShengyunPayConfigs>>;
    /** Read the purchasable credit packages, sale rows only. */
    packages(): Promise<BillingResult<readonly ShengyunPackageRow[]>>;
    /** Read one 20-row page of the account's live point packages. */
    pointPackages(page: number): Promise<BillingResult<ShengyunPointPackagesPage>>;
    /** Create one recharge order for a package and channel. */
    createOrder(packageId: number, payChannel: string): Promise<BillingResult<ShengyunOrder>>;
    /** Read one order's payment status. */
    orderStatus(orderNo: string): Promise<BillingResult<ShengyunOrder>>;
    /** Read one 20-row page of the account's orders. */
    orders(page: number): Promise<BillingResult<ShengyunOrdersPage>>;
    /** Resolve the session, then run the call; a missing SN fails loud. */
    private withSession;
}
/**
 * Register the billing service.
 * @param ctx - plugin context owning the service lifetime.
 * @param config - validated deployment configuration.
 */
export declare function apply(ctx: Context, config: Config): void;
//# sourceMappingURL=index.d.ts.map