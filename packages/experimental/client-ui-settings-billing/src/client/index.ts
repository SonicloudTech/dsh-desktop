/** Credits settings registration: two settings sections over the live billing and phone-login Remotes. */
import type { Context } from '@deepseek-ai/cordis'
import billingRemote from '@deepseek-ai/dsh-api-billing-controller/remote'
import type {} from '@deepseek-ai/dsh-api-phone-login-controller/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { BillingPackagesSection } from './BillingPackagesSection.tsx'
import { BillingRecordsSection } from './BillingRecordsSection.tsx'
import { makeRemoteBillingData } from './billing-data.ts'
import { NS, en, zh } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { [NS]: import('./locales.ts').BillingKey }
}

/** Services required by the credits settings face. */
export const inject = ['slots', 'locale', 'remote']

/**
 * Register the credits sections once the phone-login and billing Remote
 * namespaces are up. This package owns the billing namespace's client mount
 * (nothing else consumes it); load order never matters because each claim
 * waits for its service.
 * @param ctx - client plugin context.
 * @returns the disposer withdrawing the mount and both sections.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposeMount = await ctx.remote.$mount(billingRemote)
  const ui = ctx.inject(['remote.phoneLogin', 'remote.billing'], scope => registerUi(scope))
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

/** Register dictionaries and both settings sections. */
function registerUi(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'billing: dictionaries')
  const t = ctx.locale.bind(NS)
  const data = makeRemoteBillingData(ctx.remote.phoneLogin, ctx.remote.billing)
  const face = (): { t: (key: import('./locales.ts').BillingKey) => string; data: import('./billing-data.ts').BillingData } => ({ t, data })
  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'billing-packages', order: -8,
    label: () => t('navPackages'), locale: NS, inject: face,
  }, BillingPackagesSection)), 'billing: packages section')
  ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'billing-records', order: -7,
    label: () => t('navRecords'), locale: NS, inject: face,
  }, BillingRecordsSection)), 'billing: records section')
}
