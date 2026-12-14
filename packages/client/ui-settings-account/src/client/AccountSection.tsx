/** Phone-login account settings: the masked number, validity window, and sign-out. */
import { useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  PhoneLoginBalanceResult, PhoneLoginMembershipValue, PhoneLoginSessionEnded, PhoneLoginSessionView,
} from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type { PropsRuntime, PropsLocale, InjectFace, HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import { SignOutDialog } from './SignOutDialog.tsx'
import css from './AccountSection.module.css'

/** Whole login state one frame carries; `undefined` until the stream responds. */
export interface PhoneAccountState {
  /** The masked session while unexpired, otherwise `null`. */
  session: PhoneLoginSessionView | null
  /** Why the most recent session ended; `null` while one is active. */
  ended: PhoneLoginSessionEnded | null
}

/** Safe account snapshot shared by the settings page and launcher. */
export interface AccountSnapshot {
  /** Latest login state, absent until the stream responds. */
  state: PhoneAccountState | undefined
  /** Membership facade from userinfo, absent until the read lands. */
  membership: PhoneLoginMembershipValue | undefined
  /** Whether the login-state stream failed. */
  failed: boolean
}

/** Host operations injected into the Cordis-free account component. */
export interface AccountSectionInjected {
  /** Login-state owned by the Host, observed through framework hooks. */
  hooks: {
    account: HostObservable<AccountSnapshot>
    /** The newcomer-gift queue: the current claimable card, if any. */
    gift: HostObservable<import('./gift-queue.ts').GiftQueueSnapshot>
  }
  /** Gift-queue actions: claim the current card, pop it closed. */
  gift: {
    claim: () => Promise<number | undefined>
    dismiss: () => void
  }
  /** @returns after the phone session is removed. */
  signOut: () => Promise<void>
  /** Token-account balance read the launcher's credits row shows. */
  balance: () => Promise<PhoneLoginBalanceResult>
}

/** Composed account section props. */
export type AccountSectionProps =
  PropsRuntime<'settings.section'> & PropsLocale<'settings.account'> & InjectFace<AccountSectionInjected>

/**
 * @param props - localized copy, the login-state hook, and the sign-out action.
 * @returns the phone account settings page.
 */
export function AccountSection({ t, useAccount, signOut }: AccountSectionProps) {
  const { state, failed: streamFailed } = useAccount(value => value)
  const [confirming, setConfirming] = useState(false)
  const session = state?.session ?? null
  const signedIn = session !== null
  const statusText = streamFailed ? t('failed')
    : state === undefined ? t('loading')
      : signedIn ? t('signedIn')
        : state.ended === 'expired' ? t('expiredNotice')
          : state.ended === 'signed-out' ? t('signedOut') : t('signedOutNoSession')
  return (
    <section className={css.section} aria-label={t('nav')}>
      <div className={css.card}>
        <div className={css.identity}>
          <span className={css.dot}><StateDot state={signedIn ? 'done' : 'idle'} /></span>
          <div className={css.identityCopy}>
            <span className={css.name}>{signedIn ? session.phone : t('signedOut')}</span>
            <span className={css.status} role="status">{statusText}</span>
          </div>
        </div>
        {signedIn && <Button variant="outline" className={css.signOutButton} onClick={() => { setConfirming(true) }}>
          {t('signOut')}
        </Button>}
      </div>
      {confirming && signedIn && <SignOutDialog phone={session.phone} signOut={signOut}
        close={() => { setConfirming(false) }} t={t} />}
    </section>
  )
}
