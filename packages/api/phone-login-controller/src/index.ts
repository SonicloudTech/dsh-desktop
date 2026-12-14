/**
 * Host phone-login Remote owner: exposes the captcha and membership reads, the
 * verification operations, and the whole-state watch stream over the generated
 * `phoneLogin` namespace for the desktop welcome bridge and the settings UI.
 * @module @deepseek-ai/dsh-api-phone-login-controller
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-phone-login'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { streamPhoneLogin } from './observe.ts'
import type {
  PhoneLoginBalanceResult, PhoneLoginCaptchaResult, PhoneLoginFrame, PhoneLoginRecordsResult,
  PhoneLoginSendResult, PhoneLoginStateValue, PhoneLoginUserinfoResult, PhoneLoginVerifyResult,
 PhoneLoginGiftStatusResult, PhoneLoginGiftClaimResult } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host phone-login Remote namespace owner. */
    phoneLoginController: PhoneLoginController
  }
}

/** Host service backing the generated `ctx.remote.phoneLogin` namespace. */
export class PhoneLoginController extends TypertRemoteService {
  static inject = ['phoneLogin', 'typert']

  static Config = z.object({})

  /**
   * @param ctx - Host context carrying the active phone-login service.
   * @param config - deployment policy (none today; the shape keeps the loader contract).
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'phoneLoginController', { namespace: 'phoneLogin' })
    void config
  }

  /**
   * Fetch one graphic captcha for the login form.
   * @returns the image payload and its key, or the network failure.
   */
  @Remote
  getCaptcha(): Promise<PhoneLoginCaptchaResult> {
    return this.ctx.phoneLogin.getCaptcha()
  }

  /**
   * Read the whole login state after the persisted-session load settles.
   * @returns the masked session and how the last one ended.
   */
  @Remote
  async state(): Promise<PhoneLoginStateValue> {
    await this.ctx.phoneLogin.whenReady()
    return this.ctx.phoneLogin.getState()
  }

  /**
   * Read the account facade for the settings surface.
   * @returns the masked phone and membership projection, or the failure.
   */
  @Remote
  userinfo(): Promise<PhoneLoginUserinfoResult> {
    return this.ctx.phoneLogin.getUserinfo()
  }

  /**
   * Stream the whole login state: one snapshot frame on open, then one after
   * every login-state transition. The stream has no natural end; the carrier
   * closes it.
   * @param signal - stream lifetime.
   * @returns the snapshot frame sequence.
   */
  @Remote({ mode: 'stream' })
  watch(signal: AbortSignal): AsyncIterable<PhoneLoginFrame> {
    return streamPhoneLogin(this.ctx.phoneLogin, signal)
  }

  /**
   * Send the SMS code after the server validates the graphic captcha.
   * @param phone - full mainland-China mobile number.
   * @param key - captcha key from {@link getCaptcha}.
   * @param code - the user's answer to the captcha image.
   * @returns the send outcome with its resend window, or the rejecting rule.
   */
  @Remote('requestCode')
  requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult> {
    return this.ctx.phoneLogin.requestCode(phone, key, code)
  }

  /**
   * Check the SMS code and open the session on a match.
   * @param phone - full mainland-China mobile number.
   * @param code - user-entered SMS code.
   * @returns the session view on success, or the rejecting rule.
   */
  @Remote('verify')
  verify(phone: string, code: string): Promise<PhoneLoginVerifyResult> {
    return this.ctx.phoneLogin.verify(phone, code)
  }

  /**
   * End the session server-side (best effort) and remove its durable record.
   * @returns the login state after sign-out.
   */
  @Remote('signOut')
  async signOut(): Promise<PhoneLoginStateValue> {
    await this.ctx.phoneLogin.signOut()
    return this.ctx.phoneLogin.getState()
  }

  /**
   * Read the token-account balance for the settings assets card.
   * @returns the balance with lifetime totals, or the failure.
   */
  /**
   * Read one SN's signup-gift status (global per SN; 1000 maps to disabled).
   * @param sn - device serial number to check.
   */
  @Remote('giftStatus')
  giftStatus(sn: string): Promise<PhoneLoginGiftStatusResult> {
    return this.ctx.phoneLogin.giftStatus(sn)
  }

  /**
   * Claim one SN's signup gift (2001 already claimed, 1000 disabled).
   * @param sn - device serial number claiming its gift.
   */
  @Remote('giftClaim')
  giftClaim(sn: string): Promise<PhoneLoginGiftClaimResult> {
    return this.ctx.phoneLogin.giftClaim(sn)
  }

  @Remote('balance')
  balance(): Promise<PhoneLoginBalanceResult> {
    return this.ctx.phoneLogin.getBalance()
  }

  /**
   * Read one 20-row page of the token-account ledger for the settings
   * records surface.
   * @param page - 1-based ledger page to read.
   * @returns the page's rows and the full total, or the failure.
   */
  @Remote('records')
  records(page: number): Promise<PhoneLoginRecordsResult> {
    return this.ctx.phoneLogin.getRecords(page)
  }
}

/** Phone-login controller deployment policy. */
export interface Config {}

export default PhoneLoginController
