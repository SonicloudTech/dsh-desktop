/**
 * Billing wire types and endpoint calls over the shared Shengyun envelope:
 * payment-channel configs, credit packages, the point-package ledger, and the
 * recharge-order lifecycle. Every call reuses the login client's
 * {@link ShengyunClient.request} so the code/4001/error_code classification
 * stays identical to the login surface.
 *
 * @module @deepseek-ai/dsh-billing/http
 */
import { ShengyunClient, type ShengyunResult } from '@deepseek-ai/dsh-phone-login/http';
/** One payment channel the SN's company configured. */
export interface ShengyunPayConfig {
    /** Channel key, e.g. `wechat` / `alipay` / `paypal`. */
    readonly payChannel: string;
    /** Channel display note, e.g. `声云智能科技-支付宝`. */
    readonly remark: string;
    /** 1 = enabled; anything else stays off the purchase surface. */
    readonly status: number;
}
/** The payConfigs response body. */
export interface ShengyunPayConfigs {
    readonly configs: readonly ShengyunPayConfig[];
    readonly fallback: boolean;
}
/** One purchasable credit package row. */
export interface ShengyunPackageRow {
    readonly id: number;
    readonly title: string;
    /** Current price in fen. */
    readonly price: number;
    /** List price in fen; the ratio drives the discount label. */
    readonly originalPrice: number;
    /** Whole points the package grants. */
    readonly points: number;
    /** 1 = on sale. */
    readonly status: number;
}
/** One live point package of the account (the usage cards). */
export interface ShengyunPointPackage {
    readonly id: number;
    readonly title: string;
    readonly points: number;
    readonly remaining: number;
    readonly consumed: number;
    /** ISO time; null = no expiry (permanent). */
    readonly expireTime: string | null;
    readonly expired: boolean;
    /** Origin tag, e.g. `migrate` / a purchase. */
    readonly source: string;
}
/** One page of point packages. */
export interface ShengyunPointPackagesPage {
    readonly list: readonly ShengyunPointPackage[];
    readonly total: number;
}
/** One recharge order as create/status/list serve it. */
export interface ShengyunOrder {
    readonly orderNo: string;
    readonly packageId: number;
    readonly packageTitle: string;
    readonly payChannel: string;
    /** Payment payload: `weixin://…` for WeChat, a link for others. */
    readonly codeUrl: string;
    readonly amount: number;
    readonly originalPrice: number;
    readonly points: number;
    /** 0 = pending payment; 1 = paid; other values are terminal. */
    readonly status: number;
    /** ISO time of payment, null while pending. */
    readonly paidTime: string | null;
    /** Server-formatted creation time. */
    readonly createTime: string;
}
/** One page of the account's orders. */
export interface ShengyunOrdersPage {
    readonly list: readonly ShengyunOrder[];
    readonly total: number;
}
/**
 * Read the SN the payConfigs and order endpoints require from the login token
 * payload (`mouse_<base64url>.sig` carries `{id, sn, …}`).
 * @param token - the live session token.
 * @returns the SN, or undefined when absent or undecodable.
 */
export declare function decodeSnFromToken(token: string): string | undefined;
/**
 * Read the SN's company payment channels.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param sn - the device SN the config resolves by.
 */
export declare function fetchPayConfigs(client: ShengyunClient, token: string, sn: string): Promise<ShengyunResult<ShengyunPayConfigs>>;
/**
 * Read the purchasable credit packages, sale rows only.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 */
export declare function fetchPackages(client: ShengyunClient, token: string): Promise<ShengyunResult<readonly ShengyunPackageRow[]>>;
/**
 * Read one page of the account's live point packages.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param page - 1-based page number.
 */
export declare function fetchPointPackages(client: ShengyunClient, token: string, page: number): Promise<ShengyunResult<ShengyunPointPackagesPage>>;
/**
 * Create one recharge order for a package and channel.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param sn - the device SN the order binds.
 * @param packageId - the package row id.
 * @param payChannel - the channel key from payConfigs.
 */
export declare function postCreateOrder(client: ShengyunClient, token: string, sn: string, packageId: number, payChannel: string): Promise<ShengyunResult<ShengyunOrder>>;
/**
 * Read one order's payment status.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param orderNo - the order identifier.
 */
export declare function fetchOrderStatus(client: ShengyunClient, token: string, orderNo: string): Promise<ShengyunResult<ShengyunOrder>>;
/**
 * Read one page of the account's orders, newest page first.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param page - 1-based page number.
 */
export declare function fetchOrders(client: ShengyunClient, token: string, page: number): Promise<ShengyunResult<ShengyunOrdersPage>>;
//# sourceMappingURL=http.d.ts.map