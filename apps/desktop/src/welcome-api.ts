/** Operations available to the isolated native welcome renderer. */

import type { AccountView, SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type {
  PhoneLoginCaptchaResult, PhoneLoginSendResult, PhoneLoginStateValue, PhoneLoginVerifyResult,
} from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type { ProductEventMap } from '@deepseek-ai/dsh-client-product-analytics/types'
import type { DesktopLocale } from './locale.ts'

/** Private native welcome channels, installed only while its window exists. */
export const WELCOME_IPC = {
  saveApiKey: 'dsh-welcome:save-api-key',
  analytics: 'dsh-welcome:analytics',
  analyticsEnabled: 'dsh-welcome:analytics-enabled',
  skip: 'dsh-welcome:skip',
  start: 'dsh-welcome:start',
  cancel: 'dsh-welcome:cancel',
  copyLink: 'dsh-welcome:copy-link',
  state: 'dsh-welcome:state',
  takeNotice: 'dsh-welcome:take-notice',
  phoneState: 'dsh-welcome:phone-state',
  phoneCaptcha: 'dsh-welcome:phone-captcha',
  phoneRequestCode: 'dsh-welcome:phone-request-code',
  phoneVerify: 'dsh-welcome:phone-verify',
  phoneSignOut: 'dsh-welcome:phone-sign-out',
  mouseOnline: 'dsh-welcome:mouse-online',
} as const

/** Credential writes return a safe outcome without exposing Host diagnostics. */
export type WelcomeSaveResult = { readonly ok: true } | { readonly ok: false }

/** One-time notification retained by the main process until Welcome receives it. */
export type WelcomeNotice = 'session-expired' | 'phone-session-expired'

type WelcomeEventName = 'auth_page_view' | 'auth_page_click' | 'api_key_save_click'

/** Host-owned operations used by the welcome window. */
export interface WelcomeOperations {
  /** @param eventName - allowed welcome event. @param attributes - approved fields without credentials. */
  analytics?<K extends WelcomeEventName>(eventName: K, attributes: ProductEventMap[K]): Promise<void>
  /** @returns the Host's current effective collection policy. */
  analyticsEnabled(): Promise<boolean>
  /** @returns the pending notification, clearing it before another renderer can receive it. */
  takeNotice(): Promise<WelcomeNotice | undefined>
  /** @returns account state after starting a login attempt. */
  startSignIn(): Promise<AccountView>
  /** @param id - attempt to cancel. @returns the settled state. */
  cancelSignIn(id: SignInAttemptId): Promise<AccountView>
  /** @param id - current waiting attempt whose authorization URL is copied to the system clipboard. */
  copySignInLink(id: SignInAttemptId): Promise<void>

  /**
   * Store the official provider's key before entering the workspace.
   * @param value - validated, trimmed API key.
   * @returns whether the write completed, without private error details.
   */
  saveApiKey(value: string): Promise<WelcomeSaveResult>
  /**
   * Enter the workspace without writing an onboarding-completion setting.
   * @returns completion after the workspace opens.
   */
  skip(): Promise<void>
  /** Phone-login operations; an absent Host namespace reads as `state() === undefined`. */
  readonly phone: PhoneWelcomeOperations
  /**
   * Read whether any voice mouse holds a resolved serial number.
   * Absent on Hosts without the namespace; other failures throw.
   * @returns true while a mouse is online.
   */
  mouseOnline(): Promise<boolean>
}

/** Phone-login operations the welcome phone page drives. */
export interface PhoneWelcomeOperations {
  /**
   * Read the masked session after the persisted-session load settles.
   * @returns the session while unexpired, or `undefined` while no active
   * Remote serves the namespace.
   */
  state(): Promise<PhoneLoginStateValue | undefined>
  /**
   * Fetch one graphic captcha for the login form.
   * @returns the image payload and its key, or the network failure.
   */
  getCaptcha(): Promise<PhoneLoginCaptchaResult>
  /**
   * Send the SMS code after the server validates the graphic captcha.
   * @param phone - full mainland-China mobile number.
   * @param key - captcha key from {@link getCaptcha}.
   * @param code - the user's answer to the captcha image.
   * @returns the send outcome with its resend window, or the rejecting rule.
   */
  requestCode(phone: string, key: string, code: string): Promise<PhoneLoginSendResult>
  /**
   * Check the SMS code and open the session on a match.
   * @param phone - full mainland-China mobile number.
   * @param code - user-entered SMS code.
   * @returns the session view on success, or the rejecting rule.
   */
  verify(phone: string, code: string): Promise<PhoneLoginVerifyResult>
  /**
   * Close the session and remove its durable record.
   * @returns the session state after sign-out.
   */
  signOut(): Promise<PhoneLoginStateValue>
}

/** The renderer receives localized copy, login operations, and safe account snapshots. */
export type WelcomeApi = DesktopLocale & WelcomeOperations & {
  /** Whether the Host serves phone login, decided before the window loads. */
  readonly phoneActive: boolean
  /** @param listener - safe account snapshot recipient. @returns subscription disposer. */
  onAccountState(listener: (state: AccountView) => void): () => void
}

/** Authentication facts supplied at cold start or after a completed sign-out. */
export interface WelcomeAuthentication {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
  /** Whether the Host serves the phone-login Remote namespace. */
  readonly phoneLoginActive: boolean
  /** Whether a phone session is stored and unexpired. */
  readonly phoneSessionValid: boolean
  /** Whether any voice mouse holds a resolved serial number. */
  readonly mouseOnline: boolean
}

/**
 * Decide whether a startup or sign-out requires the welcome entry. While the
 * Host serves phone login, that page is the only entry: it shows until the
 * session is valid AND a mouse is online. Otherwise the legacy account/API-key
 * welcome applies.
 * @param authentication - current phone-login, account, API-key, and mouse facts.
 * @returns true when the welcome window should open.
 */
export function needsWelcome(authentication: WelcomeAuthentication): boolean {
  if (authentication.phoneLoginActive) {
    return !authentication.phoneSessionValid || !authentication.mouseOnline
  }
  return !authentication.loggedIn && !authentication.hasApiKey
}
