/**
 * Billing service: payment channels, credit packages, the point-package
 * ledger, and the recharge-order lifecycle over the live phone-login session.
 * The token and its embedded SN come from the login service; every endpoint
 * call reuses the shared Shengyun envelope through the login client.
 *
 * @module @deepseek-ai/dsh-billing
 */
import { Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { ShengyunClient } from '@deepseek-ai/dsh-phone-login/http';
import { decodeSnFromToken, fetchOrderStatus, fetchOrders, fetchPackages, fetchPayConfigs, fetchPointPackages, postCreateOrder, } from "./http.js";
/** Cordis plugin name used by loader diagnostics. */
export const name = 'billing';
/** Services required by this plugin. */
export const inject = ['phoneLogin'];
export const Config = z.object({
    baseURL: z.string().default('https://harness.sonicrhino.cc').description('声云用户端接口 origin（不带尾斜杠）'),
});
/**
 * Host billing service: resolves the session token and SN once per call, then
 * delegates to the shared-envelope endpoint functions.
 */
export class BillingService extends Service {
    static Config = Config;
    client;
    /**
     * @param ctx - plugin context owning the service lifetime.
     * @param config - validated deployment configuration.
     */
    constructor(ctx, config) {
        super(ctx, 'billing');
        this.client = new ShengyunClient({ baseURL: config.baseURL, now: Date.now, fetch: globalThis.fetch });
    }
    /** The session token and SN, or the no-session failure. */
    async session() {
        const token = await this.ctx.phoneLogin.accessToken();
        if (token === undefined)
            return { ok: false, failure: { kind: 'no-session' } };
        const sn = decodeSnFromToken(token);
        if (sn === undefined)
            return { ok: false, failure: { kind: 'rejected', message: '登录令牌未携带设备 SN，无法使用充值' } };
        return { ok: true, value: { token, sn } };
    }
    /** Run one endpoint call under the shared failure classification. */
    async run(token, call) {
        const result = await call(this.client, token);
        if (result.ok)
            return result;
        if (result.failure.kind === 'token-expired')
            return { ok: false, failure: { kind: 'expired' } };
        if (result.failure.kind === 'network')
            return { ok: false, failure: { kind: 'network' } };
        return { ok: false, failure: { kind: 'rejected', message: result.failure.message } };
    }
    /** Read the SN's company payment channels. */
    payConfigs() {
        return this.withSession(async (token, sn) => this.run(token, (client, t) => fetchPayConfigs(client, t, sn)));
    }
    /** Read the purchasable credit packages, sale rows only. */
    packages() {
        return this.withSession(async (token, _sn) => this.run(token, (client, t) => fetchPackages(client, t)));
    }
    /** Read one 20-row page of the account's live point packages. */
    pointPackages(page) {
        return this.withSession(async (token, _sn) => this.run(token, (client, t) => fetchPointPackages(client, t, page)));
    }
    /** Create one recharge order for a package and channel. */
    createOrder(packageId, payChannel) {
        return this.withSession(async (token, sn) => this.run(token, (client, t) => postCreateOrder(client, t, sn, packageId, payChannel)));
    }
    /** Read one order's payment status. */
    orderStatus(orderNo) {
        return this.withSession(async (token, _sn) => this.run(token, (client, t) => fetchOrderStatus(client, t, orderNo)));
    }
    /** Read one 20-row page of the account's orders. */
    orders(page) {
        return this.withSession(async (token, _sn) => this.run(token, (client, t) => fetchOrders(client, t, page)));
    }
    /** Resolve the session, then run the call; a missing SN fails loud. */
    async withSession(call) {
        const session = await this.session();
        if (!session.ok)
            return session;
        return call(session.value.token, session.value.sn);
    }
}
/**
 * Register the billing service.
 * @param ctx - plugin context owning the service lifetime.
 * @param config - validated deployment configuration.
 */
export function apply(ctx, config) {
    ctx.billing = new BillingService(ctx, config);
}
//# sourceMappingURL=index.js.map