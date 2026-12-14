import { FishLogo } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { BRAND_LOGO_PNG } from './brand-logo.ts'
import { NS } from './locales.ts'

/**
 * Render the official mark with the presentation requested by its host surface.
 * The brand mark follows the build's channel: `'fish'` restores the original
 * DeepSeek fish, and any other value keeps the channel's square logo bitmap.
 * @param props - Host-supplied mark presentation.
 * @returns The product logo at the requested square size.
 */
export function OfficialBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  if (process.env.DSH_CLIENT_BRAND_MARK === 'fish') return <FishLogo size={size} />
  return <img src={BRAND_LOGO_PNG} width={size} height={size} alt="" draggable={false} />
}

/**
 * Render the official name artwork without its independently slotted mark.
 * @param props - Locale seat carrying the brand-name dictionary.
 * @returns The product name text.
 */
export function OfficialBrandName({ t }: PropsLocale<typeof NS>) {
  return <span style={{ fontWeight: 600, letterSpacing: '0.2px' }}>{t('brandName')}</span>
}
