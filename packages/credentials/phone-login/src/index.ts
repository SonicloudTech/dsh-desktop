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

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { SettingsForms } from '@deepseek-ai/dsh-settings'
import { ShengyunClient, maskPhone } from './http.ts'
import type { ShengyunClientInternals, ShengyunLang } from './http.ts'
import { isMainlandPhone } from './types.ts'
import type {
  PhoneLoginBalanceResult, PhoneLoginCaptchaResult,
  PhoneLoginSendResult, PhoneLoginSessionEnded, PhoneLoginAsrToken, PhoneLoginRecordsResult,
  PhoneLoginGiftStatusResult, PhoneLoginGiftClaimResult, PhoneLoginServicesResult,
  PhoneLoginSessionSnapshot, PhoneLoginSnModelsResult, PhoneLoginUserinfoResult, PhoneLoginVerifyResult,
} from './types.ts'

export type {
  PhoneLoginBalance, PhoneLoginBalanceResult,
  PhoneLoginCaptcha, PhoneLoginCaptchaResult, PhoneLoginChangeType, PhoneLoginMembership, PhoneLoginRecordRow,
  PhoneLoginRecordsPage, PhoneLoginRecordsResult, PhoneLoginSendResult, PhoneLoginAsrToken,
  PhoneLoginGiftStatusResult, PhoneLoginGiftClaimResult,
  PhoneLoginServiceEntry, PhoneLoginServicesResult, PhoneLoginServicesSnapshot, PhoneLoginTranslateEntry, PhoneLoginWordEntry,
  PhoneLoginSessionEnded, PhoneLoginSessionSnapshot, PhoneLoginSessionView, PhoneLoginSnModel,
  PhoneLoginSnModelsResult, PhoneLoginUserinfoResult, PhoneLoginVerifyResult,
} from './types.ts'
export { isMainlandPhone, MAINLAND_PHONE_PATTERN, maskPhone } from './types.ts'
export { ShengyunClient, resolveExpireMs } from './http.ts'
export type {
  ShengyunCaptcha, ShengyunClientInternals, ShengyunFailure, ShengyunMembership, ShengyunSession,
  ShengyunAsrToken, ShengyunSnModel, ShengyunSnModels, ShengyunUserinfo,
  ShengyunServiceEntry, ShengyunServicesConfig, ShengyunTranslateEntry, ShengyunWordEntry,
} from './http.ts'

/** Where the session record lives; the payload format is this plugin's own. */
const SESSION_KEY = credentialKey('phone-login', 'session')

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Phone-number login verification and the durable session record. */
    phoneLogin: PhoneLoginService
  }
}

/**
 * The phone-login service seam. Abstract so a composition row naming this
 * package cannot register a hollow service; the plugin provides the active
 * implementation.
 */
export abstract class PhoneLoginService extends Service {
  constructor(ctx: Context) {
    if (new.target === PhoneLoginService) {
      throw new Error('phone-login owns the ctx.phoneLogin implementation; the plugin registers it')
    }
    super(ctx, 'phoneLogin')
  }

  /**
   * Await the persisted-session load (including its startup renewal attempt);
   * every other method is meaningful only after it settles.
   */
  abstract whenReady(): Promise<void>

  /**
   * Read the whole display-safe login state.
   * @returns the masked session while unexpired and how the last one ended.
   */
  abstract getState(): PhoneLoginSessionSnapshot

  /**
   * Observe login-state changes.
   * @param listener - invalidation callback.
   * @returns unsubscribe function.
   */
  abstract subscribe(listener: () => void): () => void

  /**
   * Fetch one graphic captcha for the login form.
   * @returns the image payload and its key, or the network failure.
   */
  abstract getCaptcha(): Promise<PhoneLoginCaptchaResult>

  /**
   * Send the SMS code after the server validates the graphic captcha.
   * @param phone - full mainland-China mobile number.
   * @param key - captcha key from {@link getCaptcha}.
   * @param code - the user's answer to the captcha image.
   * @returns the send outcome with its resend window, or the rejecting rule.
   */
  abstract requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult>

  /**
   * Check the SMS code and open the token session on a match.
   * @param phone - full mainland-China mobile number.
   * @param captcha - user-entered SMS code.
   * @returns the session view on success, or the rejecting rule.
   */
  abstract verify(phone: string, captcha: string): Promise<PhoneLoginVerifyResult>

  /**
   * Read the account facade for the settings surface.
   * @returns the masked phone and membership projection, or the failure.
   */
  abstract getUserinfo(): Promise<PhoneLoginUserinfoResult>

  /**
   * Read the SN-entitled chat-model catalog for host consumers in one batched
   * request; an expired token is renewed and retried once before reporting
   * `expired`.
   * @param sns - device serial numbers, comma-joined into one request.
   * @returns the enabled merged catalog weigh-descending plus the request SNs
   * the server reported invalid, or the rejecting reason.
   */
  abstract getSnModels(sns: readonly string[]): Promise<PhoneLoginSnModelsResult>

  /**
   * Read the `services/config` discovery document (OCR / translate / Word
   * endpoints) for the ScreenTool helper; an expired token is renewed and
   * retried once before reporting `expired`. Entries the response omits or
   * fills unusably drop out of the snapshot; all three missing reads as
   * `invalid` rather than an empty sign-out-shaped configuration.
   * @returns the validated snapshot, or the rejecting reason.
   */
  abstract getServicesConfig(): Promise<PhoneLoginServicesResult>

  /**
   * The live session token for host-process harness-API consumers; every call
   * reads the current value so a renewal between calls stays invisible.
   * @returns the token, or undefined while no session is open.
   */
  abstract accessToken(): Promise<string | undefined>

  /**
   * Grant one open-platform ASR voice token; an expired login token is renewed
   * and retried once before giving up. Every failure reads as `undefined` so
   * the caller can fall back to its own credentials path.
   * @returns the voice token with its deadline, or undefined while unavailable.
   */
  abstract getAsrToken(): Promise<PhoneLoginAsrToken | undefined>

  /**
   * The harness API origin the session's endpoints share.
   * @returns origin without a trailing slash.
   */
  abstract harnessOrigin(): string

  /** End the session server-side (best effort) and remove its durable record. */
  abstract signOut(): Promise<void>

  /**
   * Read the token-account balance for the settings assets card.
   * @returns the balance with lifetime totals, or the failure.
   */
  abstract getBalance(): Promise<PhoneLoginBalanceResult>

  /**
   * Read one 20-row page of the token-account ledger for the settings
   * records surfaces.
   * @param page - 1-based ledger page to read.
   * @returns the page's rows and the full total, or the failure.
   */
  abstract getRecords(page: number): Promise<PhoneLoginRecordsResult>
  abstract giftStatus(sn: string): Promise<PhoneLoginGiftStatusResult>
  abstract giftClaim(sn: string): Promise<PhoneLoginGiftClaimResult>
}

/** The active implementation's tuned rules and collaborators. */
export interface PhoneLoginInternals {
  /** API origin, no trailing slash. */
  readonly baseURL: string
  /** Channel (company) id for the `company-id` header every request carries. */
  readonly companyId: string
  /** Response-copy language read per request; absent omits the `lang` header and the server default (Chinese) applies. */
  readonly lang?: () => ShengyunLang
  /** How long two code requests for one number must stay apart, milliseconds. */
  readonly cooldownMs: number
  /** Clock, epoch milliseconds. */
  readonly now: () => number
  /** The durable session store. */
  readonly credentials: CredentialProvider
  /** Fetch implementation; tests inject fakes. */
  readonly fetch: typeof globalThis.fetch
  /** Informational log; tokens and full phone numbers never appear. */
  readonly log: (format: string, ...args: unknown[]) => void
}

/** The durable token record this plugin writes and reads back. */
interface StoredSession {
  token: string
  phone: string
  expiresAt: number
}

/**
 * Whole seconds until a deadline, never zero while it still holds.
 * @param until - deadline, epoch milliseconds.
 * @param now - current clock, epoch milliseconds.
 * @returns the ceil-rounded wait in seconds, at least one.
 */
function secondsUntil(until: number, now: number): number {
  return Math.max(1, Math.ceil((until - now) / 1000))
}

/**
 * Refresh rejections that mean the session is dead for good: 1001 missing
 * token, 1004 account disabled, 1008 beyond the refresh grace period.
 * `error_code 1000` is a transient server error and keeps the token.
 */
const TERMINAL_REFRESH_ERROR_CODES = new Set([1001, 1004, 1008])

/**
 * Resolve the Shengyun response-copy language from the host locale preference
 * (settings namespace `locale`, field `preference`): English preferences map to
 * `en`, everything else — including no selection — to the Chinese default.
 * Compositions without the settings service stay Chinese. The read goes
 * through `ctx.reflect.get('settings', false)` — the sanctioned no-inject
 * lookup — because a plain `ctx.settings` access throws in plugin contexts
 * whose fiber never declared the service.
 * @param ctx - host context carrying the settings forms.
 * @returns the language every outbound Shengyun request carries.
 */
export function shengyunLangOf(ctx: Context): ShengyunLang {
  const forms = ctx.reflect.get('settings', false) as SettingsForms | undefined
  if (forms === undefined) return 'zh'
  const value = forms.describe().find(entry => entry.ns === 'locale')?.value
  const preference = typeof value === 'object' && value !== null ? Reflect.get(value, 'preference') : undefined
  return typeof preference === 'string' && preference.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

/** The active phone-login implementation over the Shengyun client. */
export class ActivePhoneLoginService extends PhoneLoginService {
  private session: StoredSession | null = null
  private ended: PhoneLoginSessionEnded | null = null
  private readonly listeners = new Set<() => void>()
  private readonly client: ShengyunClient
  private readonly ready: Promise<void>
  private renewing: Promise<void> | undefined

  /**
   * @param ctx - plugin context owning the service lifetime.
   * @param rules - origin, cooldown, clock, store, fetch, and log.
   */
  constructor(ctx: Context, private readonly rules: PhoneLoginInternals) {
    super(ctx)
    this.client = new ShengyunClient({
      baseURL: rules.baseURL,
      companyId: rules.companyId,
      ...(rules.lang === undefined ? {} : { lang: rules.lang }),
      now: rules.now,
      fetch: rules.fetch,
    } satisfies ShengyunClientInternals)
    this.ready = this.load()
  }

  whenReady(): Promise<void> {
    return this.ready
  }

  getState(): PhoneLoginSessionSnapshot {
    const session = this.session
    if (session === null) return { session: null, ended: this.ended }
    if (session.expiresAt <= this.rules.now()) {
      // Local-clock expiry stays provisional: the refresh grace window may
      // still cover the token, and the poll-driven renewal decides.
      void this.renew(session)
      return { session: null, ended: this.ended }
    }
    this.renewWhileShort(session)
    return { session: { phone: maskPhone(session.phone), expiresAt: session.expiresAt }, ended: null }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Notify observers after a login-state transition. */
  changed(): void {
    for (const listener of [...this.listeners]) listener()
  }

  async getCaptcha(): Promise<PhoneLoginCaptchaResult> {
    await this.ready
    const result = await this.client.getCaptcha()
    if (result.ok) {
      this.rules.log('phone-login: captcha ok (image %d chars, key %d chars)', result.value.image.length, result.value.key.length)
      return { ok: true, captcha: result.value }
    }
    this.rules.log('phone-login: captcha failed — %s: %s', result.failure.kind, 'message' in result.failure ? result.failure.message : '')
    return { ok: false, reason: 'network' }
  }

  async requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult> {
    if (!isMainlandPhone(phone)) return { ok: false, reason: 'invalid-phone', retryAfterSeconds: 0 }
    if (key === '' || code === '') return { ok: false, reason: 'invalid-captcha', retryAfterSeconds: 0 }
    const now = this.rules.now()
    const prior = this.sentAt.get(phone)
    if (prior !== undefined && now - prior < this.rules.cooldownMs) {
      return { ok: false, reason: 'cooldown', retryAfterSeconds: secondsUntil(prior + this.rules.cooldownMs, now) }
    }
    const result = await this.client.sendSms(phone, key, code)
    if (!result.ok) {
      if (result.failure.kind === 'network') return { ok: false, reason: 'network', retryAfterSeconds: 0 }
      // The server rejected the graphic captcha or the phone; its copy decides.
      return { ok: false, reason: 'invalid-captcha', retryAfterSeconds: 0,
        ...(result.failure.kind === 'rejected' && result.failure.message !== '' ? { message: result.failure.message } : {}) }
    }
    this.sentAt.set(phone, now)
    return { ok: true, resendInSeconds: Math.round(this.rules.cooldownMs / 1000) }
  }

  async verify(phone: string, captcha: string): Promise<PhoneLoginVerifyResult> {
    if (!isMainlandPhone(phone)) return { ok: false, reason: 'invalid-phone' }
    if (captcha === '') return { ok: false, reason: 'code-mismatch' }
    const result = await this.client.phoneLogin(phone, captcha)
    if (!result.ok) {
      if (result.failure.kind === 'network') return { ok: false, reason: 'network' }
      const reason = result.failure.kind === 'token-expired' ? 'expired' : 'code-mismatch'
      return { ok: false, reason,
        ...(result.failure.kind === 'rejected' && result.failure.message !== '' ? { message: result.failure.message } : {}) }
    }
    const opened: StoredSession = { token: result.value.token, phone, expiresAt: result.value.expiresAt }
    this.session = opened
    this.ended = null
    this.sentAt.delete(phone)
    this.rules.log('phone-login: session opened for %s', maskPhone(phone))
    this.changed()
    // Prime the settings surface's membership read; a failure only lands in logs.
    void this.getUserinfo()
    return { ok: true, session: { phone: maskPhone(phone), expiresAt: opened.expiresAt } }
  }

  async getUserinfo(): Promise<PhoneLoginUserinfoResult> {
    const session = this.session
    if (session === null) return { ok: false, reason: 'no-session' }
    const result = await this.client.userinfo(session.token)
    if (result.ok) return { ok: true, phone: result.value.phone, membership: result.value.membership }
    if (result.failure.kind === 'token-expired') {
      // The rejection may still sit inside the refresh grace window; renewal
      // decides, and its success flips the watched state back to valid.
      if (this.session !== null) void this.renew(this.session)
      return { ok: false, reason: 'expired' }
    }
    return { ok: false, reason: 'network' }
  }

  async getSnModels(sns: readonly string[]): Promise<PhoneLoginSnModelsResult> {
    await this.ready
    const session = this.session
    if (session === null) return { ok: false, reason: 'no-session' }
    let result = await this.client.companySnModels(session.token, sns)
    if (!result.ok && result.failure.kind === 'token-expired') {
      // Renewal may still recover the grace window; retry once with whatever
      // token the renewal left behind before reporting the expiry.
      await this.renew(session)
      const token = this.session?.token
      result = token === undefined ? result : await this.client.companySnModels(token, sns)
    }
    if (result.ok) {
      // Sorting already applied the weight; direct-dial fields ride along for
      // gateway projection, the outer gateway root for its base URL. Invalid
      // SNs ride back so the caller can shrink or drop by surviving rows.
      const gatewayUrl = result.value.url
      return {
        ok: true,
        models: result.value.models.map(({ id, name, baseUrl, apiKey, reasoning, reasoningEfforts, contextLength }) => ({
          id,
          name,
          ...(baseUrl === undefined ? {} : { baseUrl }),
          ...(apiKey === undefined ? {} : { apiKey }),
          ...(reasoning === undefined ? {} : { reasoning }),
          ...(reasoningEfforts === undefined ? {} : { reasoningEfforts }),
          ...(contextLength === undefined ? {} : { contextLength }),
        })),
        invalidSns: [...result.value.invalidSns],
        ...(gatewayUrl === undefined ? {} : { gatewayUrl }),
      }
    }
    // error_code 1003: every SN in the request is unregistered.
    if (result.failure.kind === 'rejected' && result.failure.errorCode === 1003) return { ok: false, reason: 'sn-invalid' }
    if (result.failure.kind === 'token-expired') return { ok: false, reason: 'expired' }
    return { ok: false, reason: 'network' }
  }

  async getServicesConfig(): Promise<PhoneLoginServicesResult> {
    await this.ready
    const session = this.session
    if (session === null) return { ok: false, reason: 'no-session' }
    let result = await this.client.servicesConfig(session.token)
    if (!result.ok && result.failure.kind === 'token-expired') {
      // Renewal may still recover the grace window; retry once with whatever
      // token the renewal left behind before reporting the expiry.
      await this.renew(session)
      const token = this.session?.token
      result = token === undefined ? result : await this.client.servicesConfig(token)
    }
    if (result.ok) return { ok: true, services: result.value }
    if (result.failure.kind === 'token-expired') return { ok: false, reason: 'expired' }
    if (result.failure.kind === 'rejected') return { ok: false, reason: 'invalid' }
    return { ok: false, reason: 'network' }
  }

  /** Read one SN's signup-gift status. */
  async giftStatus(sn: string): Promise<PhoneLoginGiftStatusResult> {
    const token = await this.accessToken()
    if (token === undefined) return { ok: false, reason: 'no-session' }
    const result = await this.client.giftStatus(token, sn)
    if (result.ok) return { ok: true, claimed: result.value.claimed, points: result.value.points, sn: result.value.sn }
    if (result.failure.kind === 'token-expired') return { ok: false, reason: 'expired' }
    return { ok: false, reason: result.failure.kind === 'rejected' && result.failure.errorCode === 1000 ? 'disabled' : 'network' }
  }

  /** Claim one SN's signup gift into this account. */
  async giftClaim(sn: string): Promise<PhoneLoginGiftClaimResult> {
    const token = await this.accessToken()
    if (token === undefined) return { ok: false, reason: 'no-session' }
    const result = await this.client.giftClaim(token, sn)
    if (result.ok) return { ok: true, points: result.value.points, pointsBalance: result.value.pointsBalance, sn: result.value.sn }
    if (result.failure.kind === 'token-expired') return { ok: false, reason: 'expired' }
    if (result.failure.kind === 'rejected' && result.failure.errorCode === 2001) return { ok: false, reason: 'claimed' }
    if (result.failure.kind === 'rejected' && result.failure.errorCode === 1000) return { ok: false, reason: 'disabled' }
    return { ok: false, reason: 'network' }
  }

  async accessToken(): Promise<string | undefined> {
    await this.ready
    return this.session?.token
  }

  async getAsrToken(): Promise<PhoneLoginAsrToken | undefined> {
    await this.ready
    const session = this.session
    if (session === null) return undefined
    let result = await this.client.openSignGenerate(session.token)
    if (!result.ok && result.failure.kind === 'token-expired') {
      // Renewal may still recover the grace window; retry once with whatever
      // token the renewal left behind before handing the caller its fallback.
      await this.renew(session)
      const token = this.session?.token
      result = token === undefined ? result : await this.client.openSignGenerate(token)
    }
    if (result.ok) return { token: result.value.token, expiresAt: result.value.expiresAt }
    return undefined
  }

  harnessOrigin(): string {
    return this.rules.baseURL
  }

  async signOut(): Promise<void> {
    const session = this.session
    this.session = null
    if (session !== null) {
      this.ended = 'signed-out'
      this.rules.log('phone-login: session closed for %s', maskPhone(session.phone))
      await this.client.logout(session.token).catch(() => undefined)
    }
    if (session !== null) this.changed()
  }

  async getBalance(): Promise<PhoneLoginBalanceResult> {
    await this.ready
    const session = this.session
    if (session === null) return { ok: false, reason: 'no-session' }
    const result = await this.client.balance(session.token)
    if (result.ok) return { ok: true, ...result.value }
    if (result.failure.kind === 'token-expired') {
      this.endExpired()
      return { ok: false, reason: 'expired' }
    }
    // A rejected parse carries the response's data keys — the only field-level
    // evidence for a server shape change; surface it before flattening.
    if (result.failure.kind === 'rejected') {
      this.rules.log('phone-login: balance rejected — %s', result.failure.message)
    }
    return { ok: false, reason: 'network' }
  }

  async getRecords(page = 1): Promise<PhoneLoginRecordsResult> {
    await this.ready
    const session = this.session
    if (session === null) return { ok: false, reason: 'no-session' }
    const result = await this.client.records(session.token, page, 20)
    if (result.ok) return { ok: true, list: result.value.list, total: result.value.total }
    if (result.failure.kind === 'token-expired') {
      this.endExpired()
      return { ok: false, reason: 'expired' }
    }
    return { ok: false, reason: 'network' }
  }

  /** Per-number last-send timestamps driving the client cooldown. */
  private readonly sentAt = new Map<string, number>()

  /**
   * Load the persisted session and renew it. A record past its local deadline
   * is not discarded outright: the server's refresh grace window may still
   * cover it, so the renewal outcome decides between recovery and expiry.
   */
  private async load(): Promise<void> {
    // Sessions are memory-only: every launch starts signed out, and a record
    // left by an earlier build is deleted instead of restored.
    const record = await this.rules.credentials.readRecord(SESSION_KEY)
    if (record !== undefined) {
      await this.rules.credentials.deleteRecord(SESSION_KEY)
      this.rules.log('phone-login: removed persisted session from an earlier build')
    }
  }

  /** Renew a token whose remaining lifetime dropped below half. */
  private renewWhileShort(session: StoredSession): void {
    const now = this.rules.now()
    if (session.expiresAt - now > (session.expiresAt - this.sessionOpenedAt(session)) / 2) return
    void this.renew(session)
  }

  /** The opening moment a session's half-life is measured from. */
  private sessionOpenedAt(session: StoredSession): number {
    // The record keeps only the deadline; reconstructing the opening from the
    // known lifetime window would guess. Half-life against "now" renews
    // whenever less than an unknown-but-finite half remains — approximated by
    // a fixed 15-day window (refresh tokens ship 30-day; login 7-day).
    return session.expiresAt - this.approximateLifetimeMs
  }

  /** The lifetime window used for the half-life approximation, milliseconds. */
  private readonly approximateLifetimeMs = 30 * 86_400_000

  /** One renewal attempt; terminal rejections end the session, transient ones keep the token for the next poll. */
  private async renew(session: StoredSession): Promise<void> {
    if (this.session !== session || this.renewing !== undefined) return
    const attempt = (async () => {
      const result = await this.client.refreshToken(session.token)
      if (this.session !== session) return
      if (result.ok) {
        const renewed: StoredSession = { token: result.value.token, phone: session.phone, expiresAt: result.value.expiresAt }
        this.session = renewed
        this.rules.log('phone-login: session renewed for %s', maskPhone(session.phone))
        this.changed()
        return
      }
      if (result.failure.kind === 'token-expired') this.endExpired()
      else if (result.failure.kind === 'rejected' && (result.failure.errorCode === undefined || TERMINAL_REFRESH_ERROR_CODES.has(result.failure.errorCode))) {
        this.endExpired()
      }
      // A network failure or a transient error_code (1000, …) keeps the
      // current token; the next state poll retries.
    })()
    this.renewing = attempt
    try {
      await attempt
    } finally {
      this.renewing = undefined
    }
  }

  /** End the session with the expired reason and drop its record. */
  private endExpired(): void {
    const session = this.session
    if (session === null) return
    this.session = null
    this.ended = 'expired'
    this.rules.log('phone-login: session expired for %s', maskPhone(session.phone))
    this.changed()
  }
}

/** Cordis plugin identity. */
export const name = 'phone-login'

/** The durable session record requires the credential store. */
export const inject = ['credentials']

/** Deployment-level configuration; every tunable is a validated field. */
export interface Config {
  /** Shengyun user-backend origin, no trailing slash. */
  baseURL: string
  /** Channel (company) id every request carries as `company-id`; login refuses to serve without it. */
  companyId: string
  /** Seconds two code requests for one number must stay apart. */
  resendCooldownSeconds: number
}

/**
 * Production Shengyun origin every package carries by default; test builds
 * overwrite it at packaging time from the desktop origins table, so this
 * constant stays the single in-source spelling of the production origin.
 */
export const SHENGYUN_PRODUCTION_ORIGIN = 'https://harnessmaster.sonicrhino.cc'

/** Shengyun channel id every `company-id` header carries; the single in-source spelling. */
export const SHENGYUN_COMPANY_ID = '1002'

export const Config = z.object({
  baseURL: z.string().default(SHENGYUN_PRODUCTION_ORIGIN).description('声云用户端接口 origin（不带尾斜杠）；缺省生产环境，测试环境由打包注入'),
  companyId: z.string().default(SHENGYUN_COMPANY_ID).description(`声云渠道ID（company-id 请求头，${SHENGYUN_COMPANY_ID}=声云渠道）`),
  resendCooldownSeconds: z.number().min(1).max(600).step(1).default(60).description('验证码重发冷却秒数'),
})

/**
 * Register the active phone-login service.
 * @param ctx - plugin context owning the service lifetime.
 * @param config - validated deployment configuration.
 */
export function apply(ctx: Context, config: Config): void {
  console.info(`phone-login: Shengyun origin ${config.baseURL} (channel ${config.companyId})`)
  new ActivePhoneLoginService(ctx, {
    baseURL: config.baseURL,
    companyId: config.companyId,
    lang: () => shengyunLangOf(ctx),
    cooldownMs: config.resendCooldownSeconds * 1000,
    now: () => Date.now(),
    credentials: ctx.credentials,
    fetch: globalThis.fetch.bind(globalThis),
    log: (format, ...args) => { ctx.logger.info(format, ...args) },
  })
}
