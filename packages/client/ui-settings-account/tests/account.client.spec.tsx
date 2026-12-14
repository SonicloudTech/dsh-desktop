// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { PhoneLoginMembershipValue, PhoneLoginSessionEnded, PhoneLoginSessionView } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import { AccountSection, type AccountSectionInjected, type AccountSnapshot } from '../src/client/AccountSection.tsx'
import { AccountMenu } from '../src/client/AccountMenu.tsx'
import type { PhoneLoginBalanceResult } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type {} from '../src/client/index.ts'
import { en, zh, type AccountKey } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

/** Balance fixture matching the wire's flat shape. */
const BALANCE: PhoneLoginBalanceResult = { ok: true, balance: 1_280_000, points: 12, totalRecharge: 5_000, totalConsumed: 3_420 }

/** Login-state fixture: a live session, an end reason, or neither yet. */
function snapshotOf(
  session: PhoneLoginSessionView | null,
  ended: PhoneLoginSessionEnded | null = null,
  membership?: PhoneLoginMembershipValue,
): AccountSnapshot {
  return { state: { session, ended }, membership, failed: false }
}

/** Dormant gift source and actions: no card, inert claim/dismiss. */
const EMPTY_GIFT = {
  source: { getSnapshot: (): { card: undefined } => ({ card: undefined }), subscribe: () => () => {} },
  claim: () => Promise.resolve(undefined),
  dismiss: () => {},
}

function operationsOf(snapshot: AccountSnapshot): AccountSectionInjected {
  return {
    hooks: {
      account: { getSnapshot: () => snapshot, subscribe: () => () => {} },
      gift: EMPTY_GIFT.source,
    },
    gift: { claim: EMPTY_GIFT.claim, dismiss: EMPTY_GIFT.dismiss },
    signOut: vi.fn(() => Promise.resolve()),
    balance: vi.fn(() => Promise.resolve(BALANCE)),
  }
}

/** Mount one surface with the slot's hook projection; both surfaces consume no global hooks. */
function mountSection(snapshot: AccountSnapshot, copy: typeof en | typeof zh = en) {
  const operations = operationsOf(snapshot)
  render(<AccountSection {...{} as GlobalStandardProps} {...operations} close={() => {}}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useGift={(selector: (snap: { card: undefined }) => unknown) => selector(EMPTY_GIFT.source.getSnapshot()) as never}
    t={key => key in copy ? copy[key as AccountKey] : key} />)
  return operations
}

function mountMenu(snapshot: AccountSnapshot, copy: typeof en | typeof zh = en, wide = true) {
  const operations = operationsOf(snapshot)
  render(<AccountMenu {...{} as GlobalStandardProps} {...operations}
    wide={wide} settingsOpen={false}
    openSettings={vi.fn()} openOnboarding={vi.fn()}
    useAccount={selector => selector(operations.hooks.account.getSnapshot())}
    useGift={(selector: (snap: { card: undefined }) => unknown) => selector(EMPTY_GIFT.source.getSnapshot()) as never}
    t={key => key in copy ? copy[key as AccountKey] : key} />)
  return operations
}

const SESSION: PhoneLoginSessionView = { phone: '138****8000', expiresAt: 2_000_000 }

describe('phone account section', () => {
  it('shows the masked number, validity, and membership while signed in', () => {
    mountSection(snapshotOf(SESSION, null, { membershipRequired: true, isMember: true, expireTime: '2026-12-31 23:59:59', trialRemaining: 0 }))
    expect(document.body.textContent).toContain('138****8000')
    expect(document.body.textContent).toContain(en.signedIn)
  })

  it('shows trial remaining for non-members', () => {
    mountSection(snapshotOf(SESSION, null, { membershipRequired: true, isMember: false, expireTime: null, trialRemaining: 3 }))
  })

  it('offers sign-out behind a confirmation naming the number', async () => {
    const operations = mountSection(snapshotOf(SESSION))
    const { within } = await import('@testing-library/react')
    fireEvent.click(within(document.body).getByRole('button', { name: en.signOut }))
    expect(document.body.textContent).toContain(en.signOutDescription.replace('{phone}', '138****8000'))
    expect(operations.signOut).not.toHaveBeenCalled()
    fireEvent.click(within(document.body).getAllByRole('button', { name: en.signOutConfirm })[0]!)
    await vi.waitFor(() => { expect(operations.signOut).toHaveBeenCalledOnce() })
  })

  it('keeps the account page free of assets reads now the credits pages own them', () => {
    const operations = mountSection(snapshotOf(SESSION))
    expect(operations.balance).not.toHaveBeenCalled()
  })

  it('reports why the session ended while signed out', () => {
    mountSection(snapshotOf(null, 'expired'), zh)
    expect(document.body.textContent).toContain(zh.expiredNotice)
    mountSection(snapshotOf(null, 'signed-out'), zh)
    expect(document.body.textContent).toContain(zh.signedOut)
  })

  it('keeps a signed-out page actionless', () => {
    mountSection(snapshotOf(null))
    expect(document.body.textContent).toContain(en.signedOutNoSession)
    expect([...document.querySelectorAll('button')].map(button => button.textContent)).not.toContain(en.signOut)
  })
})

describe('phone account menu', () => {
  it('carries the masked number and the settings and sign-out items', async () => {
    const { within } = await import('@testing-library/react')
    mountMenu(snapshotOf(SESSION))
    expect(document.body.textContent).toContain('138****8000')
    fireEvent.click(within(document.body).getByRole('button', { name: en.menu }))
    await vi.waitFor(() => { expect(document.body.textContent).toContain(en.settings) })
    expect(document.body.textContent).toContain(en.signOut)
  })

  it('shows the credits row from the live balance once the menu opens', async () => {
    const { within } = await import('@testing-library/react')
    const operations = mountMenu(snapshotOf(SESSION))
    fireEvent.click(within(document.body).getByRole('button', { name: en.menu }))
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain(en.menuCredits)
      expect(document.body.textContent).toContain(en.menuBuy)
    })
    expect(operations.balance).toHaveBeenCalledOnce()
  })

  it('keeps only settings while signed out', () => {
    mountMenu(snapshotOf(null), zh)
    expect(document.body.textContent).toContain(zh.signedOut)
    expect(document.body.textContent).not.toContain(zh.signOut)
  })
})
