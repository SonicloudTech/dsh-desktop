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
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials';
import type { PhoneLoginBalanceResult, PhoneLoginCaptchaResult, PhoneLoginSendResult, PhoneLoginAsrToken, PhoneLoginRecordsResult, PhoneLoginSessionSnapshot, PhoneLoginSnModelsResult, PhoneLoginUserinfoResult, PhoneLoginVerifyResult } from './types.ts';
export type { PhoneLoginBalance, PhoneLoginBalanceResult, PhoneLoginCaptcha, PhoneLoginCaptchaResult, PhoneLoginChangeType, PhoneLoginMembership, PhoneLoginRecordRow, PhoneLoginRecordsPage, PhoneLoginRecordsResult, PhoneLoginSendResult, PhoneLoginAsrToken, PhoneLoginSessionEnded, PhoneLoginSessionSnapshot, PhoneLoginSessionView, PhoneLoginSnModel, PhoneLoginSnModelsResult, PhoneLoginUserinfoResult, PhoneLoginVerifyResult, } from './types.ts';
export { isMainlandPhone, MAINLAND_PHONE_PATTERN, maskPhone } from './types.ts';
export { ShengyunClient, resolveExpireMs } from './http.ts';
export type { ShengyunCaptcha, ShengyunClientInternals, ShengyunFailure, ShengyunMembership, ShengyunSession, ShengyunAsrToken, ShengyunSnModel, ShengyunSnModels, ShengyunUserinfo, } from './http.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Phone-number login verification and the durable session record. */
        phoneLogin: PhoneLoginService;
    }
}
/**
 * The phone-login service seam. Abstract so a composition row naming this
 * package cannot register a hollow service; the plugin provides the active
 * implementation.
 */
export declare abstract class PhoneLoginService extends Service {
    constructor(ctx: Context);
    /**
     * Await the persisted-session load (including its startup renewal attempt);
     * every other method is meaningful only after it settles.
     */
    abstract whenReady(): Promise<void>;
    /**
     * Read the whole display-safe login state.
     * @returns the masked session while unexpired and how the last one ended.
     */
    abstract getState(): PhoneLoginSessionSnapshot;
    /**
     * Observe login-state changes.
     * @param listener - invalidation callback.
     * @returns unsubscribe function.
     */
    abstract subscribe(listener: () => void): () => void;
    /**
     * Fetch one graphic captcha for the login form.
     * @returns the image payload and its key, or the network failure.
     */
    abstract getCaptcha(): Promise<PhoneLoginCaptchaResult>;
    /**
     * Send the SMS code after the server validates the graphic captcha.
     * @param phone - full mainland-China mobile number.
     * @param key - captcha key from {@link getCaptcha}.
     * @param code - the user's answer to the captcha image.
     * @returns the send outcome with its resend window, or the rejecting rule.
     */
    abstract requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult>;
    /**
     * Check the SMS code and open the token session on a match.
     * @param phone - full mainland-China mobile number.
     * @param captcha - user-entered SMS code.
     * @returns the session view on success, or the rejecting rule.
     */
    abstract verify(phone: string, captcha: string): Promise<PhoneLoginVerifyResult>;
    /**
     * Read the account facade for the settings surface.
     * @returns the masked phone and membership projection, or the failure.
     */
    abstract getUserinfo(): Promise<PhoneLoginUserinfoResult>;
    /**
     * Read the SN-entitled chat-model catalog for host consumers in one batched
     * request; an expired token is renewed and retried once before reporting
     * `expired`.
     * @param sns - device serial numbers, comma-joined into one request.
     * @returns the enabled merged catalog weigh-descending plus the request SNs
     * the server reported invalid, or the rejecting reason.
     */
    abstract getSnModels(sns: readonly string[]): Promise<PhoneLoginSnModelsResult>;
    /**
     * The live session token for host-process harness-API consumers; every call
     * reads the current value so a renewal between calls stays invisible.
     * @returns the token, or undefined while no session is open.
     */
    abstract accessToken(): Promise<string | undefined>;
    /**
     * Grant one open-platform ASR voice token; an expired login token is renewed
     * and retried once before giving up. Every failure reads as `undefined` so
     * the caller can fall back to its own credentials path.
     * @returns the voice token with its deadline, or undefined while unavailable.
     */
    abstract getAsrToken(): Promise<PhoneLoginAsrToken | undefined>;
    /**
     * The harness API origin the session's endpoints share.
     * @returns origin without a trailing slash.
     */
    abstract harnessOrigin(): string;
    /** End the session server-side (best effort) and remove its durable record. */
    abstract signOut(): Promise<void>;
    /**
     * Read the token-account balance for the settings assets card.
     * @returns the balance with lifetime totals, or the failure.
     */
    abstract getBalance(): Promise<PhoneLoginBalanceResult>;
    /**
     * Read one 20-row page of the token-account ledger for the settings
     * records surfaces.
     * @param page - 1-based ledger page to read.
     * @returns the page's rows and the full total, or the failure.
     */
    abstract getRecords(page: number): Promise<PhoneLoginRecordsResult>;
}
/** The active implementation's tuned rules and collaborators. */
export interface PhoneLoginInternals {
    /** API origin, no trailing slash. */
    readonly baseURL: string;
    /** How long two code requests for one number must stay apart, milliseconds. */
    readonly cooldownMs: number;
    /** Clock, epoch milliseconds. */
    readonly now: () => number;
    /** The durable session store. */
    readonly credentials: CredentialProvider;
    /** Fetch implementation; tests inject fakes. */
    readonly fetch: typeof globalThis.fetch;
    /** Informational log; tokens and full phone numbers never appear. */
    readonly log: (format: string, ...args: unknown[]) => void;
}
/** The active phone-login implementation over the Shengyun client. */
export declare class ActivePhoneLoginService extends PhoneLoginService {
    private readonly rules;
    private session;
    private ended;
    private readonly listeners;
    private readonly client;
    private readonly ready;
    private renewing;
    /**
     * @param ctx - plugin context owning the service lifetime.
     * @param rules - origin, cooldown, clock, store, fetch, and log.
     */
    constructor(ctx: Context, rules: PhoneLoginInternals);
    whenReady(): Promise<void>;
    getState(): PhoneLoginSessionSnapshot;
    subscribe(listener: () => void): () => void;
    /** Notify observers after a login-state transition. */
    changed(): void;
    getCaptcha(): Promise<PhoneLoginCaptchaResult>;
    requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult>;
    verify(phone: string, captcha: string): Promise<PhoneLoginVerifyResult>;
    getUserinfo(): Promise<PhoneLoginUserinfoResult>;
    getSnModels(sns: readonly string[]): Promise<PhoneLoginSnModelsResult>;
    accessToken(): Promise<string | undefined>;
    getAsrToken(): Promise<PhoneLoginAsrToken | undefined>;
    harnessOrigin(): string;
    signOut(): Promise<void>;
    getBalance(): Promise<PhoneLoginBalanceResult>;
    getRecords(page?: number): Promise<PhoneLoginRecordsResult>;
    /** Per-number last-send timestamps driving the client cooldown. */
    private readonly sentAt;
    /**
     * Load the persisted session and renew it. A record past its local deadline
     * is not discarded outright: the server's refresh grace window may still
     * cover it, so the renewal outcome decides between recovery and expiry.
     */
    private load;
    /** Renew a token whose remaining lifetime dropped below half. */
    private renewWhileShort;
    /** The opening moment a session's half-life is measured from. */
    private sessionOpenedAt;
    /** The lifetime window used for the half-life approximation, milliseconds. */
    private readonly approximateLifetimeMs;
    /** One renewal attempt; terminal rejections end the session, transient ones keep the token for the next poll. */
    private renew;
    /** End the session with the expired reason and drop its record. */
    private endExpired;
}
/** Cordis plugin identity. */
export declare const name = "phone-login";
/** The durable session record requires the credential store. */
export declare const inject: string[];
/** Deployment-level configuration; every tunable is a validated field. */
export interface Config {
    /** Shengyun user-backend origin, no trailing slash. */
    baseURL: string;
    /** Seconds two code requests for one number must stay apart. */
    resendCooldownSeconds: number;
}
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    baseURL: z<string, string, "defined">;
    resendCooldownSeconds: z<number, number, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    baseURL: z<string, string, "defined">;
    resendCooldownSeconds: z<number, number, "defined">;
}>>, "plain">;
/**
 * Register the active phone-login service.
 * @param ctx - plugin context owning the service lifetime.
 * @param config - validated deployment configuration.
 */
export declare function apply(ctx: Context, config: Config): void;
//# sourceMappingURL=index.d.ts.map