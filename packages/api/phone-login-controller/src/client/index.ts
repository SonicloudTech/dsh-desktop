/**
 * Browser face of the `phoneLogin` Remote namespace: the wire types a settings
 * surface renders. The Remote contribution itself mounts from its consumers
 * (`ui-settings-account`), so this entry only marks browser activation.
 * @module @deepseek-ai/dsh-api-phone-login-controller/client
 */

export type {
  PhoneLoginFrame, PhoneLoginSendResult, PhoneLoginSessionEnded, PhoneLoginSessionView,
  PhoneLoginStateValue, PhoneLoginVerifyResult,
} from '../types.ts'

/** Browser activation marker; the namespace mounts from its consumers. */
export function apply(): void {}
