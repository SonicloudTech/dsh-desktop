/** New-device gift banner above the settings launcher: claimable credits card in DSH tokens. */
import { useEffect, useState } from 'react'
import type { AccountKey } from './locales.ts'
import css from './GiftBanner.module.css'

/** Props of the gift banner. */
export interface GiftBannerProps {
  /** Localized copy. */
  t: (key: AccountKey) => string
  /** The claimable card: the SN and the points its gift grants. */
  card: { sn: string; points: number }
  /** Claim the gift; resolves true when the credits landed. */
  claim: () => Promise<boolean>
  /** Pop this card; the next queued SN surfaces, if any. */
  dismiss: () => void
}

/**
 * The banner always renders once mounted; the owner decides visibility by
 * mounting it (detection logic lands with the SN-scoped endpoints).
 *
 * @param props - copy, the points label, and the claim callback.
 * @returns the closable gift card, or nothing once dismissed/claimed.
 */
export function GiftBanner({ t, card, claim, dismiss }: GiftBannerProps) {
  const [state, setState] = useState<'idle' | 'claiming' | 'done' | 'hidden'>('idle')

  // The success strip settles the card shortly after the credits land.
  useEffect(() => {
    if (state !== 'done') return
    const timer = setTimeout(() => { setState('hidden') }, 1_500)
    return () => { clearTimeout(timer) }
  }, [state])

  if (state === 'hidden') return null

  const onClaim = (): void => {
    if (state !== 'idle') return
    setState('claiming')
    void claim().then(landed => { setState(landed ? 'done' : 'idle') })
  }

  return <div className={css.card} role="status">
    <button type="button" className={css.close} aria-label={t('giftClose')} onClick={() => { setState('hidden'); dismiss() }}>✕</button>
    <div className={css.row}>
      <span className={css.gift} aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="8" width="18" height="4" rx="1" />
          <path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8M12 8v13M12 8s-4.5.2-5.5-2C5.8 4.3 7 3 8.5 3 10.8 3 12 8 12 8zm0 0s4.5.2 5.5-2C18.2 4.3 17 3 15.5 3 13.2 3 12 8 12 8z" />
        </svg>
      </span>
      <div className={css.texts}>
        <div className={css.title}>{t('giftTitle')}</div>
        <div className={css.sub}>{t('giftSub').replace('{points}', card.points.toLocaleString('zh-CN')).replace('{tail}', card.sn.slice(-4))}</div>
      </div>
      <button type="button" className={css.claim} disabled={state === 'claiming'} onClick={onClaim}>
        {state === 'claiming' ? t('giftClaiming') : t('giftClaim')}
      </button>
    </div>
    {state === 'done' && <div className={css.ok} role="status">{t('giftDone').replace('{points}', card.points.toLocaleString('zh-CN'))}</div>}
  </div>
}
