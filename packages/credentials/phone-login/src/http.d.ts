/**
 * Shengyun user-backend HTTP client for phone login: the client-facing
 * endpoints over the shared `{code,msg,data,time}` envelope. `code=1` succeeds,
 * `0` fails, `4001` means the token died; `refreshToken` additionally reports
 * `error_code` on both outcomes and only `error_code===0` succeeds.
 * @module @deepseek-ai/dsh-phone-login/http
 */
/** Whole captcha read: the image payload plus the key its answer validates. */
export interface ShengyunCaptcha {
    /** Image payload as served (data URL or absolute URL); the page renders it directly. */
    readonly image: string;
    /** Key the graphic answer must accompany, from `getCaptcha`. */
    readonly key: string;
}
/** One logged-in account's membership facade, straight from `userinfo`. */
export interface ShengyunMembership {
    /** Whether the channel requires membership at all. */
    readonly membershipRequired: boolean;
    /** Whether an active membership covers the user. */
    readonly isMember: boolean;
    /** Membership expiry as the server formatted it, absent while not a member. */
    readonly expireTime: string | null;
    /** Remaining free-trial uses. */
    readonly trialRemaining: number;
}
/** The `userinfo` projection the settings surface renders. */
export interface ShengyunUserinfo {
    /** Masked phone number, such as `138****8000`. */
    readonly phone: string;
    /** Membership facade for trial/member display. */
    readonly membership: ShengyunMembership;
}
/** The session `phoneLogin` opens and `refreshToken` renews. */
export interface ShengyunSession {
    /** The bearer token every authorized endpoint carries as the `token` header. */
    readonly token: string;
    /** Session expiry, epoch milliseconds. */
    readonly expiresAt: number;
}
/** One SN-entitled catalog row, straight from `company.sn/models`. */
export interface ShengyunSnModel {
    /** Wire model id under the harness chat gateway (`model` column). */
    readonly id: string;
    /** Display label (`name` column); the id when the server names none. */
    readonly name: string;
    /** Server sort weight, descending in the returned list. */
    readonly weigh: number;
    /** Upstream direct-dial endpoint the row ships (`baseUrl` column), when present. */
    readonly baseUrl?: string;
    /** Upstream direct-dial key the row ships (`apiKey` column), when present. */
    readonly apiKey?: string;
}
/** The `company.sn/models` projection: enabled rows, weigh-descending, plus SN validity. */
export interface ShengyunSnModels {
    readonly models: readonly ShengyunSnModel[];
    /** Every requested SN the response's `invalid_sns` carried, in request order. */
    readonly invalidSns: readonly string[];
    /** Gateway root the response's outer `url` names, when present; Anthropic Messages joins `/v1/messages` under it. */
    readonly url?: string;
}
/** One open-platform ASR voice-token grant, straight from `open.sign/generate`. */
export interface ShengyunAsrToken {
    /** The bearer token the SiniCloud stream accepts as `X-SC-Authorization`. */
    readonly token: string;
    /** Absolute expiry, epoch milliseconds. */
    readonly expiresAt: number;
}
/** The token-account balance projection the settings assets card renders. */
export interface ShengyunBalance {
    /** Remaining token-account balance in tokens. */
    readonly balance: number;
    /** Remaining balance in whole points (1 point = 100000 tokens). */
    readonly points: number;
    /** Lifetime recharge total. */
    readonly totalRecharge: number;
    /** Lifetime consumption total. */
    readonly totalConsumed: number;
}
/** Why one ledger row changed the balance. */
export type ShengyunChangeType = 'recharge' | 'consume' | 'admin_adjust' | 'migrate';
/** One token-account ledger row, newest-first as the server serves them. */
export interface ShengyunRecordRow {
    /** Why the balance changed. */
    readonly changeType: ShengyunChangeType;
    /** Signed token delta: positive on recharge/credit, negative on consume. */
    readonly changeAmount: number;
    /** Whole-point delta on point-denominated rows (migrate), 0 otherwise. */
    readonly points: number;
    /** Balance after this row's change, in the row's own denomination. */
    readonly balanceAfter: number;
    /** Consuming model id, null on non-consume rows. */
    readonly modelId: number | null;
    /** Owning package id, null on rows without one. */
    readonly packageId: number | null;
    /** Recharge order id, null on non-recharge rows. */
    readonly orderId: number | null;
    /** Human-readable note; contains the model name on consume rows. */
    readonly remark: string;
    /** Server-formatted creation time. */
    readonly createTime: string;
}
/** One page of the token-account ledger. */
export interface ShengyunRecordsPage {
    readonly list: readonly ShengyunRecordRow[];
    /** Full row count across every page. */
    readonly total: number;
}
/** Why one request failed; every caller maps these onto its own failure copy. */
export type ShengyunFailure = {
    readonly kind: 'network';
} | {
    readonly kind: 'token-expired';
} | {
    readonly kind: 'rejected';
    readonly message: string;
    readonly errorCode?: number;
};
/** One endpoint outcome: the parsed payload or the classified failure. */
export type ShengyunResult<T> = {
    readonly ok: true;
    readonly value: T;
} | {
    readonly ok: false;
    readonly failure: ShengyunFailure;
};
/** The tunable seams the owning service injects; tests supply fakes. */
export interface ShengyunClientInternals {
    /** API origin, no trailing slash, such as `https://harness.sonicrhino.cc`. */
    readonly baseURL: string;
    /** Clock, epoch milliseconds. */
    readonly now: () => number;
    /** Fetch implementation; the production plugin passes the global. */
    readonly fetch: typeof globalThis.fetch;
}
/**
 * Normalize an `expire` field to an absolute epoch-milliseconds deadline.
 * `phoneLogin` reports a duration in seconds while `refreshToken` reports an
 * absolute epoch-seconds timestamp; anything at or above the floor reads as
 * absolute, everything below as a duration.
 * @param expire - the endpoint's `expire` field, seconds either way.
 * @param nowMs - the client clock the duration variant anchors to.
 * @returns the deadline in epoch milliseconds.
 */
export declare function resolveExpireMs(expire: number, nowMs: number): number;
/** The Shengyun client; one instance serves the whole plugin lifetime. */
export declare class ShengyunClient {
    private readonly internals;
    /**
     * @param internals - origin, clock, and fetch seams.
     */
    constructor(internals: ShengyunClientInternals);
    /**
     * Fetch one graphic captcha. The endpoint serves the raw PNG body with the
     * key in the `Key` response header — no JSON envelope. The image becomes a
     * base64 data URL so it crosses the RPC and IPC boundaries as a string.
     * @returns the image payload and its key, or the classified failure.
     */
    getCaptcha(): Promise<ShengyunResult<ShengyunCaptcha>>;
    /**
     * Send the SMS code after the server validates the graphic captcha answer.
     * @param phone - full mainland-China mobile number.
     * @param key - the captcha key from {@link getCaptcha}.
     * @param code - the user's answer to the captcha image.
     * @returns success, or the classified failure.
     */
    sendSms(phone: string, key: string, code: string): Promise<ShengyunResult<null>>;
    /**
     * Exchange the SMS code for a session token.
     * @param phone - full mainland-China mobile number.
     * @param captcha - the SMS code the user received.
     * @returns the opened session, or the classified failure.
     */
    phoneLogin(phone: string, captcha: string): Promise<ShengyunResult<ShengyunSession>>;
    /**
     * Read the account facade for the settings surface.
     * @param token - the live session token.
     * @returns the masked phone and membership projection, or the failure.
     */
    userinfo(token: string): Promise<ShengyunResult<ShengyunUserinfo>>;
    /**
     * Renew the session token. Success requires `code===1` AND `error_code===0`;
     * every non-zero `error_code` (1004 account disabled, …) fails here.
     * @param token - the token being renewed.
     * @returns the renewed session, or the failure (token-expired among them).
     */
    refreshToken(token: string): Promise<ShengyunResult<ShengyunSession>>;
    /**
     * Read the SN-entitled chat-model catalog for every requested SN in one
     * call. Rows carry the wire id, display label, and the per-model direct-dial
     * fields (`baseUrl`/`apiKey`) the server ships, plus the outer gateway `url`,
     * because consumers project the catalog onto direct-dial routes. One wire
     * name arrives once: the backend dedupes by its numeric row id, so this side
     * keeps the highest-weight entry per wire id. `invalid_sns` rows are
     * reported back verbatim; the caller decides whether surviving rows serve.
     * @param token - the live session token.
     * @param sns - device serial numbers, comma-joined into one request.
     * @returns the enabled merged catalog weigh-descending, or the classified failure.
     */
    companySnModels(token: string, sns: readonly string[]): Promise<ShengyunResult<ShengyunSnModels>>;
    /**
     * Grant one ASR voice token from the open-platform endpoint. This endpoint
     * does not ride the shared envelope: it reports success as `code=0` (the
     * rest of the backend uses `1`) and answers `data.token` plus an absolute
     * `expire_time` in seconds — the stream accepts the token directly, no
     * local signature exchange.
     * @param token - the live session token.
     * @returns the granted voice token with its deadline, or the failure.
     */
    openSignGenerate(token: string): Promise<ShengyunResult<ShengyunAsrToken>>;
    /**
     * One generic authorized call for sibling services that share this client's
     * envelope (code/4001/error_code) but own their endpoints — the billing
     * service is the first consumer. `parse` turns the endpoint `data` into its
     * typed value under the same failure classification every built-in method
     * uses.
     * @param method - HTTP verb.
     * @param path - endpoint path under the base origin.
     * @param body - request body, or undefined for none.
     * @param token - the live session token.
     * @param parse - turns the envelope `data` into the endpoint value.
     * @returns the parsed payload or the classified failure.
     */
    request<T>(method: 'GET' | 'POST', path: string, body: string | FormData | undefined, token: string, parse: (data: unknown, envelope: {
        code: number;
        msg: string;
    }) => ShengyunResult<T>): Promise<ShengyunResult<T>>;
    /**
     * Read the token-account balance for the settings assets card.
     * @param token - the live session token.
     * @returns the balance with lifetime totals, or the failure.
     */
    balance(token: string): Promise<ShengyunResult<ShengyunBalance>>;
    /**
     * Read one page of the token-account ledger (recharge/consume/adjust rows,
     * newest first).
     * @param token - the live session token.
     * @param page - 1-based page number.
     * @param pageSize - rows per page (server default 20, max 100).
     * @returns the page's rows and the full total, or the failure.
     */
    records(token: string, page: number, pageSize: number): Promise<ShengyunResult<ShengyunRecordsPage>>;
    /**
     * End the session server-side; callers treat every failure as best-effort.
     * @param token - the token being retired.
     * @returns success, or the classified failure.
     */
    logout(token: string): Promise<ShengyunResult<null>>;
    /** One request through the shared envelope; `parse` turns `data` into the endpoint value. */
    private call;
}
/**
 * Mask all but the first three and last four digits.
 * @param phone - accepted phone number.
 * @returns the masked form every view carries.
 */
export declare function maskPhone(phone: string): string;
//# sourceMappingURL=http.d.ts.map