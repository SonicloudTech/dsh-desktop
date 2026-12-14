/** Sidebar phone-account launcher with the credits row, gift banner, and sign-out action. */
import { useEffect, useRef, useState } from 'react'
import {
  Menu, IconSettingsOutlineMedium, IconUserOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PhoneLoginBalanceResult } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { AccountSectionInjected } from './AccountSection.tsx'
import { SignOutDialog } from './SignOutDialog.tsx'
import { LogoutIcon } from './LogoutIcon.tsx'
import { GiftBanner } from './GiftBanner.tsx'
import css from './AccountMenu.module.css'

/** Account launcher composed by the settings shell. */
export type AccountMenuProps = PropsRuntime<'settings.launcher'> & PropsLocale<'settings.account'> & InjectFace<AccountSectionInjected>

/**
 * @param props - sidebar geometry, settings navigation and the login-state hook.
 * @returns the phone-account menu launcher.
 */
export function AccountMenu({ wide, settingsShortcut, openSettings, useAccount, useGift, gift, signOut, balance, t }: AccountMenuProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const actionsRef = useRef({ claim: async (): Promise<number | undefined> => undefined, dismiss: (): void => {} })
  actionsRef.current = { claim: gift.claim, dismiss: gift.dismiss }
  const account = useAccount(value => value)
  const session = account.state?.session ?? null
  const signedIn = session !== null
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [credits, setCredits] = useState<PhoneLoginBalanceResult | undefined>(undefined)
  // The row reads the live balance each time the menu opens; a stale value is
  // never kept across opens.
  useEffect(() => {
    if (!open || !signedIn) return
    setCredits(undefined)
    void balance().then(setCredits).catch(() => setCredits({ ok: false, reason: 'network' }))
  }, [open, signedIn, balance])
  const creditsValue = credits === undefined || !credits.ok
    ? '—'
    : credits.points.toLocaleString('zh-CN')
  // The gift banner shows while signed in and a claimable card is queued;
  // claiming lands the points and refreshes the credits row below.
  const giftView = useGift(snapshot => snapshot)
  return <div className={css.root}>
    {signedIn && giftView.card !== undefined && <GiftBanner key={giftView.card.sn} t={t} card={giftView.card}
      claim={async () => {
        const points = await actionsRef.current.claim()
        return points !== undefined
      }}
      dismiss={() => { actionsRef.current.dismiss() }} />}
    <Menu open={open} side="top" portal autoFocus className={css.anchor}
      anchor={<button ref={trigger} type="button" className={css.trigger} data-collapsed={!wide} data-signed-out={!signedIn}
        aria-label={t('menu')} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(value => !value) }}>
        <IconUserOutlineMedium size={14} />
        {wide && <span className={css.label}>{signedIn ? session.phone : t('signedOut')}</span>}
      </button>}
      items={[
        ...(signedIn ? [
          {
            id: 'credits',
            label: <span className={css.creditsRow}>
              <span className={css.creditsCol}>
                <span className={css.creditsLabel}>{t('menuCredits')}</span>
                <strong className={css.creditsValue}>{creditsValue}</strong>
              </span>
              <span className={css.creditsBuy} aria-hidden="true">{t('menuBuy')}</span>
            </span>,
          } as const,
          { type: 'separator', id: 'credits-sep' } as const,
        ] : []),
        { id: 'settings', label: t('settings'), icon: <IconSettingsOutlineMedium size={16} />,
          ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }) },
        ...(signedIn ? [{ id: 'signout', label: t('signOut'), icon: <LogoutIcon /> }] : []),
      ]}
      onClose={() => { setOpen(false) }}
      onSelect={(id) => {
        if (id === 'credits') { setOpen(false); trigger.current?.focus(); openSettings('billing-packages', 'purchase') }
        else if (id === 'settings') { setOpen(false); trigger.current?.focus(); openSettings() }
        else if (id === 'signout') { setOpen(false); setConfirming(true) }
      }} />
    {confirming && signedIn && <SignOutDialog phone={session.phone} signOut={signOut}
      close={() => { setConfirming(false) }} t={t} />}
  </div>
}
