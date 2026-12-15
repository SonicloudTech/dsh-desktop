/** Voice-mouse UI mount: owns the experimental namespace and the settings surfaces. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-general/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { DeviceSettingsSection } from './DeviceSettingsSection.tsx'
import { TextSelectionSection } from './TextSelectionSection.tsx'
import { MouseOfflineOverlay } from './MouseOfflineOverlay.tsx'
import { VoiceMouseChip } from './VoiceMouseChip.tsx'
import { registerAiKeyDelivery } from './ai-key.ts'
import { NS, en, zh } from './locales.ts'

/** The Host plugin entry whose volatile fields this page edits. */
const UMOUSE_NS = 'experimental-voice-input-umouse'

/** Actions and observable state bound by the slot renderer. */
export interface VoiceMouseInjected {
  hooks: { voiceMouse: import('@deepseek-ai/dsh-experimental-api-voice-mouse/client').VoiceMouseSource }
  /** Open the settings dialog at the voice-mouse section. */
  openSettings: () => void
  /**
   * Dispatch one DPI value to one online device.
   * @param sn - target device serial number.
   * @param dpi - DPI value the deployment gear map knows.
   * @returns the dispatch receipt, or the business/transport failure.
   */
  setDpi: (sn: string, dpi: number) => Promise<import('@deepseek-ai/dsh-typert-protocol').RemoteResult<import('@deepseek-ai/dsh-experimental-api-voice-mouse/client').VoiceMouseSetDpiValue>>
  /** The Host settings form for the plugin namespace, or undefined while unserved. */
  configForm: () => ConfigForm<Record<string, unknown>> | undefined
}

/** Client services the mounted surfaces need. */
export const inject = ['remote', 'slots', 'locale', 'settingsShellNav', 'configForms']

/** Register the chip and the settings section once the namespace service is up. */
function registerUi(ctx: Context): void {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'voice-mouse: dictionaries')
  // One shared watch stream for the plugin's lifetime: the chip and the
  // section read the same model.
  const stopWatch = ctx.voiceMouseClient.watch()
  ctx.effect(() => () => { stopWatch() }, 'voice-mouse: device watch')

  const actions: VoiceMouseInjected = {
    hooks: { voiceMouse: ctx.voiceMouseClient.state },
    openSettings: () => { ctx.settingsShellNav.openSection('voice-mouse') },
    setDpi: (sn, dpi) => ctx.voiceMouseClient.setDpi(sn, dpi),
    configForm: () => ctx.configForms.get(UMOUSE_NS),
  }

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'voice-mouse',
    order: 10,
    locale: NS,
    inject: () => actions,
  }, VoiceMouseChip))

  // Hardware-bound usage gate: the shell-wide overlay list carries the
  // non-dismissable offline lock over the main area (the cover starts after
  // the sidebar column so navigation and settings stay reachable).
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'voice-mouse-offline-lock',
    locale: NS,
    inject: () => ({ hooks: { voiceMouse: ctx.voiceMouseClient.state } }),
  }, MouseOfflineOverlay))

  ctx.effect(() => ctx.configForms.whileServed([UMOUSE_NS], () => ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'voice-mouse',
    order: 5,
    label: () => t('nav'),
    locale: NS,
    inject: () => actions,
  }, DeviceSettingsSection))), 'voice-mouse: settings section')

  // 划词分区：仅在投影报告该构建实现了取词管线时注册（Windows MVP；
  // Mac 未实现前不出现在导航里——空分区即假开关）。
  let disposeTextSelectionSection: (() => void) | undefined
  const syncTextSelectionSection = (): void => {
    const supported = ctx.voiceMouseClient.state.getSnapshot().textSelection.supported
    if (supported && disposeTextSelectionSection === undefined) {
      disposeTextSelectionSection = ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'text-selection',
        order: 6,
        label: () => t('textSelectionNav'),
        locale: NS,
        inject: () => actions,
      }, TextSelectionSection))
    } else if (!supported && disposeTextSelectionSection !== undefined) {
      disposeTextSelectionSection()
      disposeTextSelectionSection = undefined
    }
  }
  const stopTextSelectionWatch = ctx.voiceMouseClient.state.subscribe(syncTextSelectionSection)
  syncTextSelectionSection()
  ctx.effect(() => () => {
    stopTextSelectionWatch()
    disposeTextSelectionSection?.()
  }, 'voice-mouse: text-selection section')
}

/**
 * Mount this experimental namespace without adding it to stable API Remotes.
 * @param ctx - Client runtime owning the Remote, dictionaries and slots.
 * @param contribution - generated voice-mouse Remote definitions.
 * @returns disposer joining UI and Remote withdrawal.
 */
export async function mountVoiceMouseUi(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['voiceMouseClient'], registerUi)
  // AI-key delivery arms only once every service it delivers through is up;
  // the conversation service rides with the workspace UI.
  const ai = ctx.inject(['voiceMouseClient', 'sessions', 'workspaces', 'uiWorkspace', 'conversation'], (scope) => {
    scope.effect(() => registerAiKeyDelivery(scope), 'voice-mouse: ai-key delivery')
  })
  try {
    await ui
  } catch (error) {
    await ai.dispose()
    await ui.dispose()
    await disposeRemote()
    throw error
  }
  return async () => {
    await ai.dispose()
    await ui.dispose()
    await disposeRemote()
  }
}
