/** The composer toolbar voice-mouse status chip. */

import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the ui-conversation SlotMap merge (the input.left seat).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { VoiceMouseInjected } from './index.ts'
import css from './VoiceMouse.module.css'

/** Full chip props: runtime share, injected share, and the locale seat. */
export type VoiceMouseChipProps = PropsRuntime<'conversation.input.left'>
  & PropsLocale<'settings.voiceMouse'> & InjectFace<VoiceMouseInjected>

/**
 * One-line device status before the composer submit action: the first online
 * device's battery, or an offline hint when the stack sees none. Clicking
 * opens the voice-mouse settings page.
 * @param props - locale, device state, and the settings navigation action.
 * @returns the chip, or null while the plugin serves no state.
 */
export function VoiceMouseChip({ useVoiceMouse, openSettings, t }: VoiceMouseChipProps) {
  const state = useVoiceMouse(snapshot => snapshot)
  if (state.error !== undefined && state.devices.length === 0) return null
  const online = state.devices.filter(device => device.sn !== null)
  const battery = online[0]?.battery ?? null
  return (
    <button
      type="button"
      className={`${css.chip} ${online.length > 0 ? css.chipOnline : ''}`}
      onClick={openSettings}
      aria-label={online.length > 0 ? `${t('nav')} · ${battery === null ? '' : t('battery', { value: String(battery) })}` : `${t('nav')} · ${t('chipOffline')}`}
    >
      <StateDot state={online.length > 0 ? 'done' : 'idle'} size={7} />
      {online.length === 0
        ? t('chipOffline')
        : battery === null
          ? t('nav')
          : <span className={css.batteryNum}>{t('battery', { value: String(battery) })}</span>}
    </button>
  )
}
