/**
 * Wire types of the generated `phoneLogin` Remote namespace: the masked
 * session read, the captcha and verification operations, and the membership
 * projection. Client-safe: no Host imports; the shapes mirror the
 * `ctx.phoneLogin` projection owned by phone-login (`src/index.ts`), which
 * the Host controller maps explicitly.
 * @module @deepseek-ai/dsh-api-phone-login-controller/types
 */

/** Masked session the wire carries; the full number stays Host-side. */
export interface PhoneLoginSessionView {
  /** First three and last four digits survive, e.g. `138****8000`. */
  readonly phone: string
  /** When the session stops being honored, epoch milliseconds. */
  readonly expiresAt: number
}

/** Why the most recent session ended; `null` while one is active. */
export type PhoneLoginSessionEnded = 'signed-out' | 'expired'

/** Answer to one `phoneLogin.state` request. */
export interface PhoneLoginStateValue {
  /** The masked session, or `null` once it expired or was signed out. */
  readonly session: PhoneLoginSessionView | null
  /** Why the most recent session ended; `null` while one is active. */
  readonly ended: PhoneLoginSessionEnded | null
}

/** One `phoneLogin.watch` frame: the whole login state, whole-set replacement. */
export interface PhoneLoginFrame {
  readonly type: 'snapshot'
  readonly session: PhoneLoginSessionView | null
  /** Why the most recent session ended; `null` while one is active. */
  readonly ended: 'signed-out' | 'expired' | null
}

/** One graphic captcha the login form renders. */
export interface PhoneLoginCaptchaValue {
  /** Image payload as served (data URL or absolute URL). */
  readonly image: string
  /** Key the graphic answer must accompany. */
  readonly key: string
}

/** Answer to one `phoneLogin.captcha` request. */
export type PhoneLoginCaptchaResult =
  | { readonly ok: true; readonly captcha: PhoneLoginCaptchaValue }
  | { readonly ok: false; readonly reason: 'network' }

/** Membership facade the settings account section renders. */
export interface PhoneLoginMembershipValue {
  /** Whether the channel requires membership at all. */
  readonly membershipRequired: boolean
  /** Whether an active membership covers the user. */
  readonly isMember: boolean
  /** Membership expiry as the server formatted it, absent while not a member. */
  readonly expireTime: string | null
  /** Remaining free-trial uses. */
  readonly trialRemaining: number
}

/** Answer to one `phoneLogin.userinfo` request. */
export type PhoneLoginUserinfoResult =
  | {
    readonly ok: true
    readonly phone: string
    readonly membership: PhoneLoginMembershipValue
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' }

/** Outcome of asking for one verification code. */
export type PhoneLoginSendResult =
  | {
    readonly ok: true
    /** Seconds the caller must wait before the next request. */
    readonly resendInSeconds: number
  }
  | {
    readonly ok: false
    /** Rule that refused the request. */
    readonly reason: 'invalid-phone' | 'invalid-captcha' | 'cooldown' | 'network'
    /** Seconds until the refusing rule lifts; zero when it never applied. */
    readonly retryAfterSeconds: number
    /** Server-authored rejection copy, absent when the rule is client-side. */
    readonly message?: string
  }

/** Outcome of checking one verification code. */
export type PhoneLoginVerifyResult =
  | {
    readonly ok: true
    readonly session: PhoneLoginSessionView
  }
  | {
    readonly ok: false
    /** Rule that refused the attempt. */
    readonly reason: 'invalid-phone' | 'code-mismatch' | 'expired' | 'network'
    /** Server-authored rejection copy, absent when the rule is client-side. */
    readonly message?: string
  }

/** Why one ledger row changed the balance. */
export type PhoneLoginChangeType = 'recharge' | 'consume' | 'admin_adjust' | 'migrate' | 'gift'

/** One token-account ledger row, newest-first as the server serves them. */
export interface PhoneLoginRecordValue {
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

/** Answer to one `phoneLogin.balance` request. */
export type PhoneLoginBalanceResult =
  | {
    readonly ok: true
    readonly balance: number
    readonly points: number
    readonly totalRecharge: number
    readonly totalConsumed: number
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' }

/** Answer to one `phoneLogin.giftStatus` request: one SN's gift eligibility. */
export type PhoneLoginGiftStatusResult =
  | { readonly ok: true; readonly claimed: boolean; readonly points: number; readonly sn: string }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' | 'disabled' }

/** Answer to one `phoneLogin.giftClaim` request: the landed receipt or why not. */
export type PhoneLoginGiftClaimResult =
  | { readonly ok: true; readonly points: number; readonly pointsBalance: number; readonly sn: string }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' | 'claimed' | 'disabled' }

/** Answer to one `phoneLogin.records` request. */
export type PhoneLoginRecordsResult =
  | {
    readonly ok: true
    readonly list: readonly PhoneLoginRecordValue[]
    readonly total: number
  }
  | { readonly ok: false; readonly reason: 'no-session' | 'expired' | 'network' }
