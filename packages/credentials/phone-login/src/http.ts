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
  readonly image: string
  /** Key the graphic answer must accompany, from `getCaptcha`. */
  readonly key: string
}

/** One logged-in account's membership facade, straight from `userinfo`. */
export interface ShengyunMembership {
  /** Whether the channel requires membership at all. */
  readonly membershipRequired: boolean
  /** Whether an active membership covers the user. */
  readonly isMember: boolean
  /** Membership expiry as the server formatted it, absent while not a member. */
  readonly expireTime: string | null
  /** Remaining free-trial uses. */
  readonly trialRemaining: number
}

/** The `userinfo` projection the settings surface renders. */
export interface ShengyunUserinfo {
  /** Masked phone number, such as `138****8000`. */
  readonly phone: string
  /** Membership facade for trial/member display. */
  readonly membership: ShengyunMembership
}

/** The session `phoneLogin` opens and `refreshToken` renews. */
export interface ShengyunSession {
  /** The bearer token every authorized endpoint carries as the `token` header. */
  readonly token: string
  /** Session expiry, epoch milliseconds. */
  readonly expiresAt: number
}

/** One SN-entitled catalog row, straight from `company.sn/models`. */
export interface ShengyunSnModel {
  /** Wire model id under the harness chat gateway (`model` column). */
  readonly id: string
  /** Display label (`name` column); the id when the server names none. */
  readonly name: string
  /** Server sort weight, descending in the returned list. */
  readonly weigh: number
  /** Upstream direct-dial endpoint the row ships (`baseUrl` column), when present. */
  readonly baseUrl?: string
  /** Upstream direct-dial key the row ships (`apiKey` column), when present. */
  readonly apiKey?: string
  /** `reasoning` column: 1 = thinking-level parameters take effect on this model; anything else = ignored. */
  readonly reasoning?: number
  /** `reasoningEfforts` column: wire level ids the row offers (`off`/`low`/`medium`/`high`); empty on non-reasoning rows. */
  readonly reasoningEfforts?: readonly string[]
  /** `contextWindow` column: the model's context window in tokens; 0 or absent = unconfigured. */
  readonly contextLength?: number
}

/** The `company.sn/models` projection: enabled rows, weigh-descending, plus SN validity. */
export interface ShengyunSnModels {
  readonly models: readonly ShengyunSnModel[]
  /** Every requested SN the response's `invalid_sns` carried, in request order. */
  readonly invalidSns: readonly string[]
  /** Gateway root the response's outer `url` names, when present; Anthropic Messages joins `/v1/messages` under it. */
  readonly url?: string
}

/** One open-platform ASR voice-token grant, straight from `open.sign/generate`. */
export interface ShengyunAsrToken {
  /** The bearer token the SiniCloud stream accepts as `X-SC-Authorization`. */
  readonly token: string
  /** Absolute expiry, epoch milliseconds. */
  readonly expiresAt: number
}

/** One `services/config` cloud-service entry; field names match the ScreenTool `sct_set_config` contract. */
export interface ShengyunServiceEntry {
  /** Complete upload URL for the service. */
  readonly url: string
  /** Raw user token; the SDK sends it as the `token` request header. */
  readonly token: string
}

/** Word (document conversion) entry: upload plus the same-origin status probe. */
export interface ShengyunWordEntry extends ShengyunServiceEntry {
  /** Task-status query URL; the SDK appends `task_id`. */
  readonly status_url: string
}

/** Image-translation entry carrying its direction pair. */
export interface ShengyunTranslateEntry extends ShengyunServiceEntry {
  /** Source language tag; `auto` when the server names none. */
  readonly from?: string
  /** Target language tag; `auto` when the server names none. */
  readonly to?: string
}

/**
 * Validated `services/config` snapshot. Entries whose `url`/`token` did not
 * survive parsing are absent; a missing entry hides that helper button. An
 * entirely empty snapshot rejects the read as invalid.
 */
export interface ShengyunServicesConfig {
  readonly ocr?: ShengyunServiceEntry
  readonly translate?: ShengyunTranslateEntry
  readonly word?: ShengyunWordEntry
}

/** Parse one service entry; undefined drops the entry (missing/blank url or token). */
function parseServiceEntry(entry: unknown): ShengyunServiceEntry | undefined {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return undefined
  const record = entry as Record<string, unknown>
  const url = firstString(record, ['url'])
  const token = firstString(record, ['token'])
  if (url === undefined || !/^https?:\/\//u.test(url) || token === undefined || token === '') return undefined
  return { url, token }
}

/** Parse the translate entry, keeping valid direction tags. */
function parseTranslateEntry(entry: unknown): ShengyunTranslateEntry | undefined {
  const base = parseServiceEntry(entry)
  if (base === undefined) return undefined
  const record = (entry as Record<string, unknown>)
  const from = firstString(record, ['from'])
  const to = firstString(record, ['to'])
  return { ...base, ...from === undefined ? {} : { from }, ...to === undefined ? {} : { to } }
}

/** Parse the word entry; a missing `status_url` drops it (Word cannot poll). */
function parseWordEntry(entry: unknown): ShengyunWordEntry | undefined {
  const base = parseServiceEntry(entry)
  if (base === undefined) return undefined
  const statusUrl = firstString(entry as Record<string, unknown>, ['status_url'])
  if (statusUrl === undefined || !/^https?:\/\//u.test(statusUrl)) return undefined
  return { ...base, status_url: statusUrl }
}

/** The points-account balance projection the settings assets card renders. */
export interface ShengyunBalance {
  /** Remaining balance in points; the server's sole accounting unit. */
  readonly points: number
  /** Lifetime recharge total. */
  readonly totalRecharge: number
  /** Lifetime consumption total. */
  readonly totalConsumed: number
}

/** Why one ledger row changed the balance. */
export type ShengyunChangeType = 'recharge' | 'consume' | 'admin_adjust' | 'migrate' | 'gift'

/** One token-account ledger row, newest-first as the server serves them. */
export interface ShengyunRecordRow {
  /** Why the balance changed. */
  readonly changeType: ShengyunChangeType
  /** Signed token delta: positive on recharge/credit, negative on consume. */
  readonly changeAmount: number
  /** Whole-point delta on point-denominated rows (migrate), 0 otherwise. */
  readonly points: number
  /** Balance after this row's change, in the row's own denomination. */
  readonly balanceAfter: number
  /** Consuming model id, null on non-consume rows. */
  readonly modelId: number | null
  /** Owning package id, null on rows without one. */
  readonly packageId: number | null
  /** Recharge order id, null on non-recharge rows. */
  readonly orderId: number | null
  /** Human-readable note; contains the model name on consume rows. */
  readonly remark: string
  /** Server-formatted creation time. */
  readonly createTime: string
}

/** One page of the token-account ledger. */
export interface ShengyunRecordsPage {
  readonly list: readonly ShengyunRecordRow[]
  /** Full row count across every page. */
  readonly total: number
}

/** Why one request failed; every caller maps these onto its own failure copy. */
export type ShengyunFailure =
  | { readonly kind: 'network' }
  | { readonly kind: 'token-expired' }
  | { readonly kind: 'rejected'; readonly message: string; readonly errorCode?: number }

/** One endpoint outcome: the parsed payload or the classified failure. */
export type ShengyunResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: ShengyunFailure }

/** Response-copy language the Shengyun wire carries; the server default matches `zh`. */
export type ShengyunLang = 'zh' | 'en'

/** The tunable seams the owning service injects; tests supply fakes. */
export interface ShengyunClientInternals {
  /** API origin, no trailing slash, such as `https://harness.sonicrhino.cc`. */
  readonly baseURL: string
  /** Channel (company) id carried as the `company-id` header on every request; login refuses to serve without it. */
  readonly companyId: string
  /** Current response-copy language, read per request; absent omits the `lang` header and the server default (Chinese) applies. */
  readonly lang?: () => ShengyunLang
  /** Clock, epoch milliseconds. */
  readonly now: () => number
  /** Fetch implementation; the production plugin passes the global. */
  readonly fetch: typeof globalThis.fetch
}

/** Durations and absolute timestamps differ by three orders of magnitude; the boundary is stable. */
const ABSOLUTE_EXPIRE_FLOOR = 100_000_000

/**
 * Normalize an `expire` field to an absolute epoch-milliseconds deadline.
 * `phoneLogin` reports a duration in seconds while `refreshToken` reports an
 * absolute epoch-seconds timestamp; anything at or above the floor reads as
 * absolute, everything below as a duration.
 * @param expire - the endpoint's `expire` field, seconds either way.
 * @param nowMs - the client clock the duration variant anchors to.
 * @returns the deadline in epoch milliseconds.
 */
export function resolveExpireMs(expire: number, nowMs: number): number {
  return expire >= ABSOLUTE_EXPIRE_FLOOR ? expire * 1000 : nowMs + expire * 1000
}

/** The lifetime assumed when nothing names one, seconds; tokens ship 30-day expiries. */
const FALLBACK_LIFETIME_SECONDS = 30 * 86_400

/**
 * Read the absolute expiry inside a `mouse_` token's base64url payload.
 * @param token - a session token from `phoneLogin` or `refreshToken`.
 * @returns epoch seconds, absent when the payload does not decode to one.
 */
function tokenExpSeconds(token: string): number | undefined {
  if (!token.startsWith('mouse_')) return undefined
  const payload = token.slice('mouse_'.length).split('.')[0]
  if (payload === undefined || payload === '') return undefined
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
    return typeof decoded.exp === 'number' ? decoded.exp : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolve a session deadline from every shape the endpoints have served: an
 * explicit numeric `expire` first (documented, duration or absolute), then the
 * token payload's own `exp`, then the documented 30-day lifetime.
 * @param token - the session token the response carried.
 * @param record - the endpoint's `data` object.
 * @param nowMs - the client clock, epoch milliseconds.
 * @returns the deadline in epoch milliseconds.
 */
function resolveSessionDeadlineMs(token: string, record: Record<string, unknown>, nowMs: number): number {
  const user = record.user
  for (const source of [record.expire, typeof user === 'object' && user !== null && !Array.isArray(user) ? (user as Record<string, unknown>).expire : undefined]) {
    if (typeof source === 'number') return resolveExpireMs(source, nowMs)
  }
  const exp = tokenExpSeconds(token)
  if (exp !== undefined) return exp * 1000
  return nowMs + FALLBACK_LIFETIME_SECONDS * 1000
}

/** Parse the shared envelope body; throws only on non-JSON transport output. */
async function parseEnvelope(
  response: Response,
): Promise<{ code: number; msg: string; time: number; data: unknown; errorCode?: number | undefined; errorMsg?: string | undefined }> {
  const body = (await response.json()) as Record<string, unknown>
  return {
    code: typeof body.code === 'number' ? body.code : Number.NaN,
    msg: typeof body.msg === 'string' ? body.msg : '',
    time: typeof body.time === 'number' ? body.time : 0,
    data: 'data' in body ? body.data : undefined,
    ...(typeof body.error_code === 'number' ? { errorCode: body.error_code } : {}),
    ...(typeof body.error_msg === 'string' ? { errorMsg: body.error_msg } : {}),
  }
}

/** One SN-scoped signup gift status row. */
export interface ShengyunGiftStatus {
  readonly sn: string
  /** Whether this SN's gift was already claimed, anywhere. */
  readonly claimed: boolean
  /** Configured gift points; 0 while the gift is disabled. */
  readonly points: number
  readonly pointsTokens: number
}

/** One SN gift claim receipt. */
export interface ShengyunGiftClaim {
  readonly sn: string
  readonly points: number
  readonly pointsTokens: number
  readonly pointsBalance: number
  readonly tokenBalance: number
}

/** The Shengyun client; one instance serves the whole plugin lifetime. */
export class ShengyunClient {
  private readonly internals: ShengyunClientInternals

  /**
   * @param internals - origin, clock, language, and fetch seams.
   */
  constructor(internals: ShengyunClientInternals) {
    this.internals = internals
  }

  /** The response-language header; an absent seam omits it so the server default applies. */
  private languageHeader(): Record<string, string> {
    let lang: ShengyunLang | undefined
    try {
      lang = this.internals.lang?.()
    } catch (error: unknown) {
      // A broken language seam degrades to omitting the header; a rejected
      // login request (the try below classifies every throw as a network
      // failure) costs far more than English error copy ever will.
      if (!this.languageWarned) {
        this.languageWarned = true
        console.warn(`phone-login: language seam failed: ${String(error)}`)
      }
      return {}
    }
    return lang === undefined ? {} : { lang }
  }

  /** Whether the one-time language-seam warning already went out. */
  private languageWarned = false

  /**
   * Fetch one graphic captcha. The endpoint serves the raw PNG body with the
   * key in the `Key` response header — no JSON envelope. The image becomes a
   * base64 data URL so it crosses the RPC and IPC boundaries as a string.
   * @returns the image payload and its key, or the classified failure.
   */
  async getCaptcha(): Promise<ShengyunResult<ShengyunCaptcha>> {
    let response: Response
    try {
      response = await this.internals.fetch(`${this.internals.baseURL}/api/ajax/getCaptcha`, {
        method: 'GET',
        headers: { 'company-id': this.internals.companyId, ...this.languageHeader() },
      })
    } catch {
      return { ok: false, failure: { kind: 'network' } }
    }
    if (!response.ok) return { ok: false, failure: { kind: 'network' } }
    // Read the key from direct get() first, then fall back to a case-insensitive
    // forEach scan — some fetch implementations normalize custom header names
    // differently between environments.
    let key = response.headers.get('key')
    if (key === null || key === '') {
      response.headers.forEach((value, name) => {
        if (name.toLowerCase() === 'key' && value !== '' && key === null) key = value
      })
    }
    if (key === null || key === '') {
      return { ok: false, failure: { kind: 'rejected', message: 'captcha response missing key header' } }
    }
    try {
      const buffer = new Uint8Array(await response.arrayBuffer())
      // Node's Buffer handles the full 0-255 range without btoa's binary-string quirks.
      const base64 = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).toString('base64')
      return { ok: true, value: { image: `data:${response.headers.get('content-type') ?? 'image/png'};base64,${base64}`, key } }
    } catch {
      return { ok: false, failure: { kind: 'network' } }
    }
  }

  /**
   * Send the SMS code after the server validates the graphic captcha answer.
   * @param phone - full mainland-China mobile number.
   * @param key - the captcha key from {@link getCaptcha}.
   * @param code - the user's answer to the captcha image.
   * @returns success, or the classified failure.
   */
  async sendSms(phone: string, key: string, code: string): Promise<ShengyunResult<null>> {
    const form = new FormData()
    form.set('phone', phone)
    form.set('event', 'captcha')
    form.set('key', key)
    form.set('code', code)
    return this.call('POST', 'api/user.sms/send', form, undefined, () => ({ ok: true, value: null }))
  }

  /**
   * Exchange the SMS code for a session token.
   * @param phone - full mainland-China mobile number.
   * @param captcha - the SMS code the user received.
   * @returns the opened session, or the classified failure.
   */
  async phoneLogin(phone: string, captcha: string): Promise<ShengyunResult<ShengyunSession>> {
    const form = new FormData()
    form.set('phone', phone)
    form.set('captcha', captcha)
    return this.call('POST', 'api/user.user/phoneLogin', form, undefined, (data) => {
      const record = data as Record<string, unknown>
      const token = firstString(record, ['token'])
      if (token === undefined) {
        // The server's `msg` reads "success" here; name the gap instead.
        return { ok: false, failure: { kind: 'rejected', message: `login response missing token; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } }
      }
      return { ok: true, value: { token, expiresAt: resolveSessionDeadlineMs(token, record, this.internals.now()) } }
    })
  }

  /**
   * Read the account facade for the settings surface.
   * @param token - the live session token.
   * @returns the masked phone and membership projection, or the failure.
   */
  async userinfo(token: string): Promise<ShengyunResult<ShengyunUserinfo>> {
    return this.call('GET', 'api/user.user/userinfo', undefined, token, (data) => {
      const record = data as Record<string, unknown>
      const user = record.user as Record<string, unknown> | undefined
      const rawPhone = user !== undefined && typeof user.phone === 'string' ? user.phone : undefined
      if (user === undefined || rawPhone === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: `userinfo response missing user.phone; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } }
      }
      // The membership block is snake_case in the docs and the user record
      // behind it already ships camelCase; accept both spellings.
      const membership = record.membership as Record<string, unknown> | undefined
      const trialRemaining = [membership?.trial_remaining, membership?.trialRemaining].find(value => typeof value === 'number')
      return {
        ok: true,
        value: {
          phone: maskPhone(rawPhone),
          membership: {
            membershipRequired: membership?.membership_required === true || membership?.membershipRequired === true,
            isMember: membership?.is_member === true || membership?.isMember === true,
            expireTime: firstString(membership ?? {}, ['expire_time', 'expireTime']) ?? null,
            trialRemaining: typeof trialRemaining === 'number' ? trialRemaining : 0,
          },
        },
      }
    })
  }

  /**
   * Renew the session token. Success requires `code===1` AND `error_code===0`;
   * every non-zero `error_code` (1004 account disabled, …) fails here.
   * @param token - the token being renewed.
   * @returns the renewed session, or the failure (token-expired among them).
   */
  async refreshToken(token: string): Promise<ShengyunResult<ShengyunSession>> {
    const body = JSON.stringify({ token })
    return this.call('POST', 'api/user.user/refreshToken', body, token, (data) => {
      const record = data as Record<string, unknown>
      const next = firstString(record, ['token'])
      if (next === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: `refresh response missing token; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } }
      }
      return { ok: true, value: { token: next, expiresAt: resolveSessionDeadlineMs(next, record, this.internals.now()) } }
    })
  }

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
  async companySnModels(token: string, sns: readonly string[]): Promise<ShengyunResult<ShengyunSnModels>> {
    const body = JSON.stringify({ sn: sns.join(',') })
    return this.call('POST', 'api/company.sn/models', body, token, (data) => {
      const record = data as Record<string, unknown>
      const reported = new Set(Array.isArray(record.invalid_sns)
        ? record.invalid_sns.filter((value): value is string => typeof value === 'string')
        : [])
      const invalidSns = sns.filter(sn => reported.has(sn))
      const url = firstString(record, ['url'])
      const rows = Array.isArray(record.models) ? record.models : []
      const models: ShengyunSnModel[] = []
      for (const row of rows) {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
        const entry = row as Record<string, unknown>
        if (entry.status !== 1) continue
        const id = typeof entry.model === 'string' && entry.model !== '' ? entry.model : undefined
        if (id === undefined) continue
        const baseUrl = typeof entry.baseUrl === 'string' && entry.baseUrl !== '' ? entry.baseUrl : undefined
        const apiKey = typeof entry.apiKey === 'string' && entry.apiKey !== '' ? entry.apiKey : undefined
        const reasoning = typeof entry.reasoning === 'number' ? entry.reasoning : 0
        const efforts = Array.isArray(entry.reasoningEfforts)
          ? entry.reasoningEfforts.filter((value): value is string => typeof value === 'string')
          : []
        const contextLength = typeof entry.contextWindow === 'number' && entry.contextWindow > 0
          ? entry.contextWindow : undefined
        models.push({
          id,
          name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : id,
          weigh: typeof entry.weigh === 'number' ? entry.weigh : 0,
          ...(baseUrl === undefined ? {} : { baseUrl }),
          ...(apiKey === undefined ? {} : { apiKey }),
          ...(reasoning === 1 && efforts.length > 0 ? { reasoning, reasoningEfforts: efforts } : {}),
          ...(contextLength === undefined ? {} : { contextLength }),
        })
      }
      models.sort((a, b) => b.weigh - a.weigh)
      // The backend merges per-company lists deduplicating by its numeric row
      // id, so one wire name can arrive twice; the first (highest-weight)
      // entry wins or the route registry rejects the whole catalog.
      const seen = new Set<string>()
      const unique: ShengyunSnModel[] = []
      for (const model of models) {
        if (seen.has(model.id)) continue
        seen.add(model.id)
        unique.push(model)
      }
      return { ok: true, value: { models: unique, invalidSns, ...(url === undefined ? {} : { url }) } }
    })
  }

  /**
   * Read the `services/config` discovery document: OCR / translate / Word
   * endpoints for the logged-in user. Entries the response omits or fills
   * with unusable `url`/`token` values drop out; all three missing rejects
   * the read so a misconfigured gateway surfaces as `invalid`, not as an
   * empty configuration the helper would treat as a sign-out.
   * @param token - the live session token.
   */
  async servicesConfig(token: string): Promise<ShengyunResult<ShengyunServicesConfig>> {
    return this.call('GET', 'api/services/config', undefined, token, (data) => {
      const record = data as Record<string, unknown>
      const services = record.services
      if (services === null || typeof services !== 'object' || Array.isArray(services)) {
        return { ok: false, failure: { kind: 'rejected', message: 'services/config: services object missing' } }
      }
      const entries = services as Record<string, unknown>
      const ocr = parseServiceEntry(entries.ocr)
      const translate = parseTranslateEntry(entries.translate)
      const word = parseWordEntry(entries.word)
      if (ocr === undefined && translate === undefined && word === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: 'services/config: no usable service entry' } }
      }
      return {
        ok: true,
        value: {
          ...ocr === undefined ? {} : { ocr },
          ...translate === undefined ? {} : { translate },
          ...word === undefined ? {} : { word },
        },
      }
    })
  }

  /**
   * Read one SN's signup-gift status. The gift is global per SN: first
   * account to claim it wins, so any other account sees claimed=true.
   * @param token - the live session token.
   * @param sn - the device serial number to check.
   */
  async giftStatus(token: string, sn: string): Promise<ShengyunResult<ShengyunGiftStatus>> {
    return this.call('GET', `api/user.gift/status?sn=${encodeURIComponent(sn)}`, undefined, token, (data) => {
      const record = data as Record<string, unknown>
      if (typeof record !== 'object' || record === null) {
        return { ok: false, failure: { kind: 'rejected', message: 'gift/status: response is not an object' } }
      }
      const claimed = record.claimed === true
      const points = typeof record.points === 'number' ? record.points : undefined
      if (points === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: 'gift/status: response missing points' } }
      }
      return {
        ok: true,
        value: { sn: typeof record.sn === 'string' ? record.sn : sn, claimed, points, pointsTokens: typeof record.pointsTokens === 'number' ? record.pointsTokens : 0 },
      }
    })
  }

  /**
   * Claim one SN's signup gift into this account. 2001 means the SN was
   * claimed anywhere already; 1000 means the gift is disabled.
   * @param token - the live session token.
   * @param sn - the device serial number claiming its gift.
   */
  async giftClaim(token: string, sn: string): Promise<ShengyunResult<ShengyunGiftClaim>> {
    return this.call('POST', 'api/user.gift/claim', JSON.stringify({ sn }), token, (data) => {
      const record = data as Record<string, unknown>
      if (typeof record !== 'object' || record === null) {
        return { ok: false, failure: { kind: 'rejected', message: 'gift/claim: response is not an object' } }
      }
      const points = typeof record.points === 'number' ? record.points : undefined
      if (points === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: 'gift/claim: response missing points' } }
      }
      return {
        ok: true,
        value: {
          sn: typeof record.sn === 'string' ? record.sn : sn,
          points,
          pointsTokens: typeof record.pointsTokens === 'number' ? record.pointsTokens : 0,
          pointsBalance: typeof record.pointsBalance === 'number' ? record.pointsBalance : 0,
          tokenBalance: typeof record.tokenBalance === 'number' ? record.tokenBalance : 0,
        },
      }
    })
  }

  /**
   * Grant one ASR voice token from the open-platform endpoint. This endpoint
   * does not ride the shared envelope: it reports success as `code=0` (the
   * rest of the backend uses `1`) and answers `data.token` plus an absolute
   * `expire_time` in seconds — the stream accepts the token directly, no
   * local signature exchange.
   * @param token - the live session token.
   * @returns the granted voice token with its deadline, or the failure.
   */
  async openSignGenerate(token: string): Promise<ShengyunResult<ShengyunAsrToken>> {
    let response: Response
    try {
      response = await this.internals.fetch(`${this.internals.baseURL}/api/open.sign/generate`, {
        method: 'POST',
        headers: { token, 'content-type': 'application/json', ...this.languageHeader() },
        body: '{}',
      })
    } catch {
      return { ok: false, failure: { kind: 'network' } }
    }
    if (!response.ok) return { ok: false, failure: { kind: 'network' } }
    let body: Record<string, unknown>
    try {
      body = await response.json() as Record<string, unknown>
    } catch {
      return { ok: false, failure: { kind: 'network' } }
    }
    const code = typeof body.code === 'number' ? body.code : Number.NaN
    if (code === 4001) return { ok: false, failure: { kind: 'token-expired' } }
    const data = body.data
    const grant = data !== null && typeof data === 'object' && !Array.isArray(data) && typeof (data as Record<string, unknown>).token === 'string'
      ? (data as Record<string, unknown>).token as string
      : undefined
    if ((code !== 0 && code !== 1) || grant === undefined || grant === '') {
      const message = typeof body.msg === 'string' && body.msg !== '' ? body.msg : `code=${String(code)}`
      return { ok: false, failure: { kind: 'rejected', message } }
    }
    const expire = data as Record<string, unknown>
    const expiresAt = typeof expire.expire_time === 'number' && Number.isFinite(expire.expire_time)
      ? resolveExpireMs(expire.expire_time, this.internals.now())
      : this.internals.now() + 3_600_000
    return { ok: true, value: { token: grant, expiresAt } }
  }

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
  request<T>(
    method: 'GET' | 'POST',
    path: string,
    body: string | FormData | undefined,
    token: string,
    parse: (data: unknown, envelope: { code: number; msg: string; time: number }) => ShengyunResult<T>,
  ): Promise<ShengyunResult<T>> {
    return this.call(method, path, body, token, parse)
  }

  /**
   * Read the token-account balance for the settings assets card.
   * @param token - the live session token.
   * @returns the balance with lifetime totals, or the failure.
   */
  async balance(token: string): Promise<ShengyunResult<ShengyunBalance>> {
    return this.call('GET', 'api/user.token/balance', undefined, token, (data) => {
      const record = data as Record<string, unknown>
      if (typeof record.points !== 'number' || typeof record.totalRecharge !== 'number' || typeof record.totalConsumed !== 'number') {
        return { ok: false, failure: { kind: 'rejected', message: `balance response missing fields; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } }
      }
      // The pre-2026-12 shape also carried a token-denominated `balance`;
      // points is the sole accounting unit now, so extra fields are ignored.
      return { ok: true, value: { points: record.points, totalRecharge: record.totalRecharge, totalConsumed: record.totalConsumed } }
    })
  }

  /**
   * Read one page of the token-account ledger (recharge/consume/adjust rows,
   * newest first).
   * @param token - the live session token.
   * @param page - 1-based page number.
   * @param pageSize - rows per page (server default 20, max 100).
   * @returns the page's rows and the full total, or the failure.
   */
  async records(token: string, page: number, pageSize: number): Promise<ShengyunResult<ShengyunRecordsPage>> {
    return this.call('GET', `api/user.token/records?page=${String(page)}&pageSize=${String(pageSize)}`, undefined, token, (data) => {
      const record = data as Record<string, unknown>
      const list = record.list
      if (!Array.isArray(list) || typeof record.total !== 'number') {
        return { ok: false, failure: { kind: 'rejected', message: `records response missing list/total; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } }
      }
      const rows: ShengyunRecordRow[] = []
      for (const entry of list) {
        if (typeof entry !== 'object' || entry === null) {
          return { ok: false, failure: { kind: 'rejected', message: 'records response list row is not an object' } }
        }
        const row = entry as Record<string, unknown>
        const changeType = row.changeType
        if (changeType !== 'recharge' && changeType !== 'consume' && changeType !== 'admin_adjust' && changeType !== 'migrate' && changeType !== 'gift') {
          return { ok: false, failure: { kind: 'rejected', message: `records response row has unknown changeType ${String(changeType)}` } }
        }
        if (typeof row.changeAmount !== 'number' || typeof row.balanceAfter !== 'number' || typeof row.createTime !== 'string') {
          return { ok: false, failure: { kind: 'rejected', message: 'records response row missing changeAmount/balanceAfter/createTime' } }
        }
        rows.push({
          changeType,
          changeAmount: row.changeAmount,
          points: typeof row.points === 'number' ? row.points : 0,
          balanceAfter: row.balanceAfter,
          modelId: typeof row.modelId === 'number' && row.modelId !== 0 ? row.modelId : null,
          packageId: typeof row.packageId === 'number' && row.packageId !== 0 ? row.packageId : null,
          orderId: typeof row.orderId === 'number' && row.orderId !== 0 ? row.orderId : null,
          remark: typeof row.remark === 'string' ? row.remark : '',
          createTime: row.createTime,
        })
      }
      return { ok: true, value: { list: rows, total: record.total } }
    })
  }

  /**
   * End the session server-side; callers treat every failure as best-effort.
   * @param token - the token being retired.
   * @returns success, or the classified failure.
   */
  async logout(token: string): Promise<ShengyunResult<null>> {
    return this.call('POST', 'api/user.user/logout', undefined, token, () => ({ ok: true, value: null }))
  }

  /** One request through the shared envelope; `parse` turns `data` into the endpoint value. */
  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body: string | FormData | undefined,
    token: string | undefined,
    parse: (data: unknown, envelope: { code: number; msg: string; time: number }) => ShengyunResult<T>,
    extraHeaders?: Record<string, string>,
  ): Promise<ShengyunResult<T>> {
    let response: Response
    try {
      response = await this.internals.fetch(`${this.internals.baseURL}/${path}`, {
        method,
        ...(body === undefined ? {} : { body }),
        headers: {
          // Every string body on this wire is JSON; the backend rejects
          // JSON POSTs whose content-type says text/plain.
          ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
          'company-id': this.internals.companyId,
          ...(token === undefined ? {} : { token }),
          ...this.languageHeader(),
          ...extraHeaders,
        },
      })
    } catch {
      return { ok: false, failure: { kind: 'network' } }
    }
    if (!response.ok) return { ok: false, failure: { kind: 'network' } }
    let envelope: { code: number; msg: string; time: number; data: unknown; errorCode?: number | undefined; errorMsg?: string | undefined }
    try {
      envelope = await parseEnvelope(response)
    } catch {
      return { ok: false, failure: { kind: 'network' } }
    }
    if (envelope.code === 4001) return { ok: false, failure: { kind: 'token-expired' } }
    if (envelope.code !== 1) return { ok: false, failure: { kind: 'rejected', message: envelope.msg || 'request rejected' } }
    if (envelope.errorCode !== undefined && envelope.errorCode !== 0) {
      // These envelopes keep msg=success; error_msg owns the reason, and a bare
      // `error_code N` must replace it when error_msg is empty.
      return { ok: false, failure: { kind: 'rejected', message: envelope.errorMsg || `error_code ${String(envelope.errorCode)}`, errorCode: envelope.errorCode } }
    }
    return parse(envelope.data, envelope)
  }
}

/** Read the first present string field among candidates. */
function firstString(source: Record<string, unknown>, names: readonly string[]): string | undefined {
  for (const name of names) {
    if (typeof source[name] === 'string') return source[name]
  }
  return undefined
}

/**
 * Mask all but the first three and last four digits.
 * @param phone - accepted phone number.
 * @returns the masked form every view carries.
 */
export function maskPhone(phone: string): string {
  if (phone.length < 8) return '*'.repeat(phone.length)
  return `${phone.slice(0, 3)}${'*'.repeat(phone.length - 7)}${phone.slice(-4)}`
}
