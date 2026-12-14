/** Phone-login account settings registration over the live `phoneLogin` Remote stream. */
import type { Context } from '@deepseek-ai/cordis'
import phoneLoginRemote from '@deepseek-ai/dsh-api-phone-login-controller/remote'
import type { PhoneLoginFrame } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { AccountMenu } from './AccountMenu.tsx'
import { GiftQueue, bindGiftQueue } from './gift-queue.ts'
import { AccountSection, type AccountSectionInjected, type AccountSnapshot } from './AccountSection.tsx'
import { en, zh, type AccountKey } from './locales.ts'
export type { AccountSectionInjected, AccountSectionProps } from './AccountSection.tsx'
export type { AccountMenuProps } from './AccountMenu.tsx'
export type { AccountSnapshot } from './AccountSection.tsx'
export type { AccountKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'settings.account': AccountKey }
}

/** Services required by the phone account settings face. */
export const inject = ['slots', 'locale', 'remote']

/**
 * Register the phone-login account section and sidebar launcher; the live
 * watch stream keeps every surface on the host's login state, and sign-out
 * hands the desktop back to the login page through the host's own watchers.
 * @param ctx - client plugin context.
 * @returns the disposer joining the Remote mount and the UI fiber.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeMount = await ctx.remote.$mount(phoneLoginRemote)
  // The namespace property exists only after the mount above, so the UI fiber
  // claims `remote.phoneLogin` from a child scope rather than the static inject.
  const ui = ctx.inject(['remote.phoneLogin'], (scope) => registerUi(scope))
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await disposeMount()
    throw error
  }
  return async () => {
    await ui.dispose()
    await disposeMount()
  }
}

/** Register dictionaries, the watch stream, and both slot faces. */
function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('settings.account', { en, zh }), 'account: dictionaries')
  const t = ctx.locale.bind('settings.account')
  let snapshot: AccountSnapshot = { state: undefined, membership: undefined, failed: false }
  const listeners = new Set<() => void>()
  const publish = (value: AccountSnapshot): void => {
    snapshot = value
    for (const listener of [...listeners]) listener()
  }
  const stream = ctx.remote.$stream<PhoneLoginFrame>({
    name: 'phoneLogin',
    open: signal => ctx.remote.phoneLogin.watch(signal),
    ended: () => new Error('phone-login stream ended'),
  })
  let disposed = false
  // The newcomer-gift queue stays dormant until a device with a resolved
  // SN connects and the account is signed in; the banner subscribes below.
  // Unwrap the transport envelope: a dead transport reads as a network miss.
  const giftQueue = new GiftQueue({
    giftStatus: async sn => {
      const envelope = await ctx.remote.phoneLogin.giftStatus(sn)
      return envelope.ok ? envelope.value : { ok: false, reason: 'network' as const }
    },
    giftClaim: async sn => {
      const envelope = await ctx.remote.phoneLogin.giftClaim(sn)
      return envelope.ok ? envelope.value : { ok: false, reason: 'network' as const }
    },
  })
  // The device table lives behind the voice-mouse client service; wait for
  // it in its own fiber so this plugin never fails when that stack is absent.
  ctx.inject(['voiceMouseClient'], scope => {
    const stopDevices = bindGiftQueue(giftQueue, scope.voiceMouseClient.state)
    return () => { stopDevices() }
  })

  const giftSource = {
    getSnapshot: () => giftQueue.getSnapshot(),
    subscribe: (listener: () => void) => giftQueue.subscribe(listener),
  }
  const giftActions = {
    claim: () => giftQueue.claim(),
    dismiss: () => giftQueue.dismiss(),
  }

  const operations: AccountSectionInjected = {
    gift: giftActions,
    signOut: async () => {
      const result = await ctx.remote.phoneLogin.signOut()
      if (result.ok) return
      throw result.error
    },
    balance: async () => {
      const result = await ctx.remote.phoneLogin.balance()
      if (result.ok) return result.value
      throw result.error
    },
    hooks: {
      gift: giftSource,
      account: {
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      },
    },
  }
  /** Fetch the membership facade once per session; failures leave the row absent. */
  const refreshMembership = (): void => {
    void ctx.remote.phoneLogin.userinfo().then((result) => {
      if (!mounted() || !result.ok || !result.value.ok) return
      publish({ ...snapshot, membership: result.value.membership })
    }).catch(() => undefined)
  }
  const mounted = (): boolean => !disposed
  void (async () => {
    let signedIn: boolean | undefined = undefined
    for await (const frame of stream) {
      publish({ ...snapshot, state: { session: frame.value.session, ended: frame.value.ended }, failed: false })
      frame.accept()
      // Login/logout edges hand the gift queue a fresh session: every SN
      // re-detects, in-flight answers from the old session are discarded.
      const now = frame.value.session !== null
      if (signedIn !== undefined && now !== signedIn) giftQueue.reset()
      signedIn = now
      if (frame.value.session !== null && snapshot.membership === undefined) refreshMembership()
    }
  })().catch((error: unknown) => {
    console.error('[phone-account] login stream failed', error)
    if (!disposed) publish({ ...snapshot, failed: true })
  })
  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'account', order: -10, label: () => t('nav'),
    locale: 'settings.account', inject: () => operations,
  }, AccountSection)), 'account: settings section')
  ctx.effect(() => ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher', locale: 'settings.account', inject: () => operations,
  }, AccountMenu)), 'account: sidebar launcher')
  ctx.effect(() => () => { disposed = true; return stream.dispose() }, 'account: login stream')
}
