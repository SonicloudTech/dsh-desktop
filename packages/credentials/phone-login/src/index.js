/**
 * Phone-number SMS login against the Shengyun user backend: graphic captcha →
 * SMS code → token session. The `ctx.phoneLogin` service keeps the durable
 * token record the desktop welcome gate reads at cold start, silently renews
 * the token while its remaining lifetime drops below half, and ends the
 * session with a reason (`expired`/`signed-out`) the surfaces display. Host
 * consumers also read token-backed harness data through this seam — the
 * SN chat-model catalog and the live bearer token — so the token never leaves
 * the process boundary.
 * @module @deepseek-ai/dsh-phone-login
 */
import { Service } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { ShengyunClient, maskPhone } from "./http.js";
import { isMainlandPhone } from "./types.js";
export { isMainlandPhone, MAINLAND_PHONE_PATTERN, maskPhone } from "./types.js";
export { ShengyunClient, resolveExpireMs } from "./http.js";
/** Where the session record lives; the payload format is this plugin's own. */
const SESSION_KEY = credentialKey('phone-login', 'session');
/**
 * The phone-login service seam. Abstract so a composition row naming this
 * package cannot register a hollow service; the plugin provides the active
 * implementation.
 */
export class PhoneLoginService extends Service {
    constructor(ctx) {
        if (new.target === PhoneLoginService) {
            throw new Error('phone-login owns the ctx.phoneLogin implementation; the plugin registers it');
        }
        super(ctx, 'phoneLogin');
    }
}
/**
 * Validate a durable session record on the way in; the payload format is
 * written by this plugin and anything else is corruption, not a session.
 * @param record - the stored record.
 * @returns the session when the record carries a well-formed one.
 */
function parseSessionRecord(record) {
    if (record.kind !== 'grant')
        return undefined;
    const payload = record.payload;
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload))
        return undefined;
    const { token, phone, expiresAt } = payload;
    if (typeof token !== 'string' || token === '' || typeof phone !== 'string' || !isMainlandPhone(phone))
        return undefined;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt))
        return undefined;
    return { token, phone, expiresAt };
}
/**
 * Whole seconds until a deadline, never zero while it still holds.
 * @param until - deadline, epoch milliseconds.
 * @param now - current clock, epoch milliseconds.
 * @returns the ceil-rounded wait in seconds, at least one.
 */
function secondsUntil(until, now) {
    return Math.max(1, Math.ceil((until - now) / 1000));
}
/**
 * Refresh rejections that mean the session is dead for good: 1001 missing
 * token, 1004 account disabled, 1008 beyond the refresh grace period.
 * `error_code 1000` is a transient server error and keeps the token.
 */
const TERMINAL_REFRESH_ERROR_CODES = new Set([1001, 1004, 1008]);
/** The active phone-login implementation over the Shengyun client. */
export class ActivePhoneLoginService extends PhoneLoginService {
    rules;
    session = null;
    ended = null;
    listeners = new Set();
    client;
    ready;
    renewing;
    /**
     * @param ctx - plugin context owning the service lifetime.
     * @param rules - origin, cooldown, clock, store, fetch, and log.
     */
    constructor(ctx, rules) {
        super(ctx);
        this.rules = rules;
        this.client = new ShengyunClient({
            baseURL: rules.baseURL,
            now: rules.now,
            fetch: rules.fetch,
        });
        this.ready = this.load();
    }
    whenReady() {
        return this.ready;
    }
    getState() {
        const session = this.session;
        if (session === null)
            return { session: null, ended: this.ended };
        if (session.expiresAt <= this.rules.now()) {
            // Local-clock expiry stays provisional: the refresh grace window may
            // still cover the token, and the poll-driven renewal decides.
            void this.renew(session);
            return { session: null, ended: this.ended };
        }
        this.renewWhileShort(session);
        return { session: { phone: maskPhone(session.phone), expiresAt: session.expiresAt }, ended: null };
    }
    subscribe(listener) {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
    /** Notify observers after a login-state transition. */
    changed() {
        for (const listener of [...this.listeners])
            listener();
    }
    async getCaptcha() {
        await this.ready;
        const result = await this.client.getCaptcha();
        if (result.ok) {
            this.rules.log('phone-login: captcha ok (image %d chars, key %d chars)', result.value.image.length, result.value.key.length);
            return { ok: true, captcha: result.value };
        }
        this.rules.log('phone-login: captcha failed — %s: %s', result.failure.kind, 'message' in result.failure ? result.failure.message : '');
        return { ok: false, reason: 'network' };
    }
    async requestCode(phone, key, code) {
        if (!isMainlandPhone(phone))
            return { ok: false, reason: 'invalid-phone', retryAfterSeconds: 0 };
        if (key === '' || code === '')
            return { ok: false, reason: 'invalid-captcha', retryAfterSeconds: 0 };
        const now = this.rules.now();
        const prior = this.sentAt.get(phone);
        if (prior !== undefined && now - prior < this.rules.cooldownMs) {
            return { ok: false, reason: 'cooldown', retryAfterSeconds: secondsUntil(prior + this.rules.cooldownMs, now) };
        }
        const result = await this.client.sendSms(phone, key, code);
        if (!result.ok) {
            if (result.failure.kind === 'network')
                return { ok: false, reason: 'network', retryAfterSeconds: 0 };
            // The server rejected the graphic captcha or the phone; its copy decides.
            return { ok: false, reason: 'invalid-captcha', retryAfterSeconds: 0,
                ...(result.failure.kind === 'rejected' && result.failure.message !== '' ? { message: result.failure.message } : {}) };
        }
        this.sentAt.set(phone, now);
        return { ok: true, resendInSeconds: Math.round(this.rules.cooldownMs / 1000) };
    }
    async verify(phone, captcha) {
        if (!isMainlandPhone(phone))
            return { ok: false, reason: 'invalid-phone' };
        if (captcha === '')
            return { ok: false, reason: 'code-mismatch' };
        const result = await this.client.phoneLogin(phone, captcha);
        if (!result.ok) {
            if (result.failure.kind === 'network')
                return { ok: false, reason: 'network' };
            const reason = result.failure.kind === 'token-expired' ? 'expired' : 'code-mismatch';
            return { ok: false, reason,
                ...(result.failure.kind === 'rejected' && result.failure.message !== '' ? { message: result.failure.message } : {}) };
        }
        const opened = { token: result.value.token, phone, expiresAt: result.value.expiresAt };
        this.session = opened;
        this.ended = null;
        this.sentAt.delete(phone);
        await this.rules.credentials.modifyRecord(SESSION_KEY, () => Promise.resolve({
            kind: 'grant',
            payload: { token: opened.token, phone: opened.phone, expiresAt: opened.expiresAt },
        }));
        this.rules.log('phone-login: session opened for %s', maskPhone(phone));
        this.changed();
        // Prime the settings surface's membership read; a failure only lands in logs.
        void this.getUserinfo();
        return { ok: true, session: { phone: maskPhone(phone), expiresAt: opened.expiresAt } };
    }
    async getUserinfo() {
        const session = this.session;
        if (session === null)
            return { ok: false, reason: 'no-session' };
        const result = await this.client.userinfo(session.token);
        if (result.ok)
            return { ok: true, phone: result.value.phone, membership: result.value.membership };
        if (result.failure.kind === 'token-expired') {
            // The rejection may still sit inside the refresh grace window; renewal
            // decides, and its success flips the watched state back to valid.
            if (this.session !== null)
                void this.renew(this.session);
            return { ok: false, reason: 'expired' };
        }
        return { ok: false, reason: 'network' };
    }
    async getSnModels(sns) {
        await this.ready;
        const session = this.session;
        if (session === null)
            return { ok: false, reason: 'no-session' };
        let result = await this.client.companySnModels(session.token, sns);
        if (!result.ok && result.failure.kind === 'token-expired') {
            // Renewal may still recover the grace window; retry once with whatever
            // token the renewal left behind before reporting the expiry.
            await this.renew(session);
            const token = this.session?.token;
            result = token === undefined ? result : await this.client.companySnModels(token, sns);
        }
        if (result.ok) {
            // Sorting already applied the weight; direct-dial fields ride along for
            // gateway projection, the outer gateway root for its base URL. Invalid
            // SNs ride back so the caller can shrink or drop by surviving rows.
            const gatewayUrl = result.value.url;
            return {
                ok: true,
                models: result.value.models.map(({ id, name, baseUrl, apiKey }) => ({
                    id,
                    name,
                    ...(baseUrl === undefined ? {} : { baseUrl }),
                    ...(apiKey === undefined ? {} : { apiKey }),
                })),
                invalidSns: [...result.value.invalidSns],
                ...(gatewayUrl === undefined ? {} : { gatewayUrl }),
            };
        }
        // error_code 1003: every SN in the request is unregistered.
        if (result.failure.kind === 'rejected' && result.failure.errorCode === 1003)
            return { ok: false, reason: 'sn-invalid' };
        if (result.failure.kind === 'token-expired')
            return { ok: false, reason: 'expired' };
        return { ok: false, reason: 'network' };
    }
    async accessToken() {
        await this.ready;
        return this.session?.token;
    }
    async getAsrToken() {
        await this.ready;
        const session = this.session;
        if (session === null)
            return undefined;
        let result = await this.client.openSignGenerate(session.token);
        if (!result.ok && result.failure.kind === 'token-expired') {
            // Renewal may still recover the grace window; retry once with whatever
            // token the renewal left behind before handing the caller its fallback.
            await this.renew(session);
            const token = this.session?.token;
            result = token === undefined ? result : await this.client.openSignGenerate(token);
        }
        if (result.ok)
            return { token: result.value.token, expiresAt: result.value.expiresAt };
        return undefined;
    }
    harnessOrigin() {
        return this.rules.baseURL;
    }
    async signOut() {
        const session = this.session;
        this.session = null;
        if (session !== null) {
            this.ended = 'signed-out';
            this.rules.log('phone-login: session closed for %s', maskPhone(session.phone));
            await this.client.logout(session.token).catch(() => undefined);
        }
        await this.rules.credentials.deleteRecord(SESSION_KEY);
        if (session !== null)
            this.changed();
    }
    async getBalance() {
        await this.ready;
        const session = this.session;
        if (session === null)
            return { ok: false, reason: 'no-session' };
        const result = await this.client.balance(session.token);
        if (result.ok)
            return { ok: true, ...result.value };
        if (result.failure.kind === 'token-expired') {
            this.endExpired();
            return { ok: false, reason: 'expired' };
        }
        return { ok: false, reason: 'network' };
    }
    async getRecords(page = 1) {
        await this.ready;
        const session = this.session;
        if (session === null)
            return { ok: false, reason: 'no-session' };
        const result = await this.client.records(session.token, page, 20);
        if (result.ok)
            return { ok: true, list: result.value.list, total: result.value.total };
        if (result.failure.kind === 'token-expired') {
            this.endExpired();
            return { ok: false, reason: 'expired' };
        }
        return { ok: false, reason: 'network' };
    }
    /** Per-number last-send timestamps driving the client cooldown. */
    sentAt = new Map();
    /**
     * Load the persisted session and renew it. A record past its local deadline
     * is not discarded outright: the server's refresh grace window may still
     * cover it, so the renewal outcome decides between recovery and expiry.
     */
    async load() {
        const record = await this.rules.credentials.readRecord(SESSION_KEY);
        if (record === undefined)
            return;
        const stored = parseSessionRecord(record);
        if (stored === undefined) {
            await this.rules.credentials.deleteRecord(SESSION_KEY);
            return;
        }
        this.session = stored;
        if (stored.expiresAt > this.rules.now())
            this.changed();
        await this.renew(stored);
    }
    /** Renew a token whose remaining lifetime dropped below half. */
    renewWhileShort(session) {
        const now = this.rules.now();
        if (session.expiresAt - now > (session.expiresAt - this.sessionOpenedAt(session)) / 2)
            return;
        void this.renew(session);
    }
    /** The opening moment a session's half-life is measured from. */
    sessionOpenedAt(session) {
        // The record keeps only the deadline; reconstructing the opening from the
        // known lifetime window would guess. Half-life against "now" renews
        // whenever less than an unknown-but-finite half remains — approximated by
        // a fixed 15-day window (refresh tokens ship 30-day; login 7-day).
        return session.expiresAt - this.approximateLifetimeMs;
    }
    /** The lifetime window used for the half-life approximation, milliseconds. */
    approximateLifetimeMs = 30 * 86_400_000;
    /** One renewal attempt; terminal rejections end the session, transient ones keep the token for the next poll. */
    async renew(session) {
        if (this.session !== session || this.renewing !== undefined)
            return;
        const attempt = (async () => {
            const result = await this.client.refreshToken(session.token);
            if (this.session !== session)
                return;
            if (result.ok) {
                const renewed = { token: result.value.token, phone: session.phone, expiresAt: result.value.expiresAt };
                this.session = renewed;
                await this.rules.credentials.modifyRecord(SESSION_KEY, () => Promise.resolve({
                    kind: 'grant',
                    payload: { token: renewed.token, phone: renewed.phone, expiresAt: renewed.expiresAt },
                }));
                this.rules.log('phone-login: session renewed for %s', maskPhone(session.phone));
                this.changed();
                return;
            }
            if (result.failure.kind === 'token-expired')
                this.endExpired();
            else if (result.failure.kind === 'rejected' && (result.failure.errorCode === undefined || TERMINAL_REFRESH_ERROR_CODES.has(result.failure.errorCode))) {
                this.endExpired();
            }
            // A network failure or a transient error_code (1000, …) keeps the
            // current token; the next state poll retries.
        })();
        this.renewing = attempt;
        try {
            await attempt;
        }
        finally {
            this.renewing = undefined;
        }
    }
    /** End the session with the expired reason and drop its record. */
    endExpired() {
        const session = this.session;
        if (session === null)
            return;
        this.session = null;
        this.ended = 'expired';
        this.rules.log('phone-login: session expired for %s', maskPhone(session.phone));
        void this.rules.credentials.deleteRecord(SESSION_KEY).catch((error) => {
            // A failed cleanup leaves a stale record the next load discards.
            this.rules.log('phone-login: expired-session cleanup failed: %s', error);
        });
        this.changed();
    }
}
/** Cordis plugin identity. */
export const name = 'phone-login';
/** The durable session record requires the credential store. */
export const inject = ['credentials'];
export const Config = z.object({
    baseURL: z.string().default('https://harness.sonicrhino.cc').description('声云用户端接口 origin（不带尾斜杠）'),
    resendCooldownSeconds: z.number().min(1).max(600).step(1).default(60).description('验证码重发冷却秒数'),
});
/**
 * Register the active phone-login service.
 * @param ctx - plugin context owning the service lifetime.
 * @param config - validated deployment configuration.
 */
export function apply(ctx, config) {
    new ActivePhoneLoginService(ctx, {
        baseURL: config.baseURL,
        cooldownMs: config.resendCooldownSeconds * 1000,
        now: () => Date.now(),
        credentials: ctx.credentials,
        fetch: globalThis.fetch.bind(globalThis),
        log: (format, ...args) => { ctx.logger.info(format, ...args); },
    });
}
//# sourceMappingURL=index.js.map