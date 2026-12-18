/**
 * Client-safe phone-login views and pure helpers: the wire projections carry
 * only masked phone numbers, and the views stay free of the HTTP client's
 * transport details.
 * @module @deepseek-ai/dsh-phone-login/types
 */

/** Display-safe session projection; the phone number never travels whole. */
export interface PhoneLoginSessionView {
  /** Masked phone number, such as `138****8000`. */
  readonly phone: string
  /** Session expiry, epoch milliseconds. */
  readonly expiresAt: number
}

/** Why the last session ended; `null` while one is active or none ever did. */
export type PhoneLoginSessionEnded = 'signed-out' | 'expired'

/** Whole login-state read: the masked session and how the last one ended. */
export interface PhoneLoginSessionSnapshot {
  /** The masked session while unexpired, otherwise `null`. */
  readonly session: PhoneLoginSessionView | null
  /** End reason of the most recent session, for expiry notices. */
  readonly ended: PhoneLoginSessionEnded | null
}

/** One graphic captcha the login form renders. */
export interface PhoneLoginCaptcha {
  /** Image payload as served (data URL or absolute URL). */
  readonly image: string
  /** Key the graphic answer must accompany. */
  readonly key: string
}

/** One captcha fetch outcome. */
export type PhoneLoginCaptchaResult =
  | { readonly ok: true; readonly captcha: PhoneLoginCaptcha }
  | { readonly ok: false; readonly reason: 'network' }

/** One verification-code request outcome. */
export type PhoneLoginSendResult =
  | {
    readonly ok: true
    /** How long the next request must wait, seconds. */
    readonly resendInSeconds: number
  }
  | {
    readonly ok: false
    /** Which rule rejected the request. */
    readonly reason: 'invalid-phone' | 'invalid-captcha' | 'cooldown' | 'network'
    /** Non-zero only while a timed rejection holds, seconds. */
    readonly retryAfterSeconds: number
    /** Server-authored rejection copy, absent when the rule is client-side. */
    readonly message?: string
  }

/** One verification attempt outcome; success carries the session view. */
export type PhoneLoginVerifyResult =
  | {
    readonly ok: true
    readonly session: PhoneLoginSessionView
  }
  | {
    readonly ok: false
    /** Which rule rejected the attempt. */
    readonly reason: 'invalid-phone' | 'code-mismatch' | 'expired' | 'network'
    /** Server-authored rejection copy, absent when the rule is client-side. */
    readonly message?: string
  }

/** Membership facade the settings account section renders. */
export interface PhoneLoginMembership {
  /** Whether the channel requires membership at all. */
  readonly membershipRequired: boolean
  /** Whether an active membership covers the user. */
  readonly isMember: boolean
  /** Membership expiry as the server formatted it, absent while not a member. */
  readonly expireTime: string | null
  /** Remaining free-trial uses. */
  readonly trialRemaining: number
}

/** One `userinfo` read for the settings surface. */
export type PhoneLoginUserinfoResult =
  | {
    readonly ok: true
    readonly phone: string
    readonly membership: PhoneLoginMembership
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' }

/** One SN-entitled catalog row the harness chat gateway serves. */
export interface PhoneLoginSnModel {
  /** Wire model id under the harness chat gateway. */
  readonly id: string
  /** Display label; the id when the server names none. */
  readonly name: string
  /** Upstream direct-dial endpoint the row ships, when present. */
  readonly baseUrl?: string
  /** Upstream direct-dial key the row ships, when present. */
  readonly apiKey?: string
}

/** One `company.sn/models` catalog read for host consumers. */
export type PhoneLoginSnModelsResult =
  | {
    readonly ok: true
    /** Enabled rows, server weight descending. */
    readonly models: readonly PhoneLoginSnModel[]
    /** Request SNs the server's `invalid_sns` reported, in request order. */
    readonly invalidSns: readonly string[]
    /** Gateway root the response's outer `url` names, when present. */
    readonly gatewayUrl?: string
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'sn-invalid' | 'expired' | 'network' }

/** One open-platform ASR voice-token grant for host consumers. */
export interface PhoneLoginAsrToken {
  /** The bearer token the SiniCloud stream accepts as `X-SC-Authorization`. */
  readonly token: string
  /** Absolute expiry, epoch milliseconds. */
  readonly expiresAt: number
}

/**
 * One `services/config` cloud-service descriptor. Field names match the
 * ScreenTool `sct_set_config` contract verbatim, so the snapshot serializes
 * straight into the helper's `services` object without a mapping layer.
 */
export interface PhoneLoginServiceEntry {
  /** Complete upload URL for the service. */
  readonly url: string
  /** Raw user token; the SDK sends it as the `token` request header. */
  readonly token: string
}

/** Word (document conversion) entry: upload plus the same-origin status probe. */
export interface PhoneLoginWordEntry extends PhoneLoginServiceEntry {
  /** Task-status query URL; the SDK appends `task_id`. */
  readonly status_url: string
}

/** Image-translation entry carrying its direction pair. */
export interface PhoneLoginTranslateEntry extends PhoneLoginServiceEntry {
  /** Source language tag; `auto` by default. */
  readonly from?: string
  /** Target language tag; `auto` by default. */
  readonly to?: string
}

/**
 * Validated `services/config` snapshot: only entries whose `url` and `token`
 * survived parsing. A missing entry hides that service's button in the helper.
 */
export interface PhoneLoginServicesSnapshot {
  readonly ocr?: PhoneLoginServiceEntry
  readonly translate?: PhoneLoginTranslateEntry
  readonly word?: PhoneLoginWordEntry
}

/** One `services/config` read for host consumers. */
export type PhoneLoginServicesResult =
  | { readonly ok: true; readonly services: PhoneLoginServicesSnapshot }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' | 'invalid' }

/** Token-account balance projection the settings assets card renders. */
export interface PhoneLoginBalance {
  /** Remaining token-account balance in tokens. */
  readonly balance: number
  /** Remaining balance in whole points (1 point = 100000 tokens). */
  readonly points: number
  /** Lifetime recharge total. */
  readonly totalRecharge: number
  /** Lifetime consumption total. */
  readonly totalConsumed: number
}

/** Why one ledger row changed the balance. */
export type PhoneLoginChangeType = 'recharge' | 'consume' | 'admin_adjust' | 'migrate' | 'gift'

/** One token-account ledger row, newest-first as the server serves them. */
export interface PhoneLoginRecordRow {
  /** Why the balance changed. */
  readonly changeType: PhoneLoginChangeType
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
export interface PhoneLoginRecordsPage {
  readonly list: readonly PhoneLoginRecordRow[]
  /** Full row count across every page. */
  readonly total: number
}

/** One token-account balance read for the settings surface. */
export type PhoneLoginBalanceResult =
  | {
    readonly ok: true
    readonly balance: number
    readonly points: number
    readonly totalRecharge: number
    readonly totalConsumed: number
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' }

/** One token-account ledger read for the settings surface. */
/** Answer to one `phoneLogin.giftStatus` request: one SN's gift eligibility. */
export type PhoneLoginGiftStatusResult =
  | { readonly ok: true; readonly claimed: boolean; readonly points: number; readonly sn: string }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' | 'disabled' }

/** Answer to one `phoneLogin.giftClaim` request: the landed receipt or why not. */
export type PhoneLoginGiftClaimResult =
  | { readonly ok: true; readonly points: number; readonly pointsBalance: number; readonly sn: string }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' | 'claimed' | 'disabled' }

export type PhoneLoginRecordsResult =
  | {
    readonly ok: true
    readonly list: readonly PhoneLoginRecordRow[]
    readonly total: number
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' }

/** Mainland-China mobile numbers the flow accepts. */
export const MAINLAND_PHONE_PATTERN = /^1[3-9]\d{9}$/u

/**
 * Whether a phone number is a mainland-China mobile number.
 * @param phone - candidate number, exactly eleven digits.
 * @returns true when the flow accepts the number.
 */
export function isMainlandPhone(phone: string): boolean {
  return MAINLAND_PHONE_PATTERN.test(phone)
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
