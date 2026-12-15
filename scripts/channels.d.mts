/** Brand names one channel pins for both interface locales. */
export interface DesktopChannelBrand {
  readonly zh: string
  readonly en: string
}

/** Channel-varying values one built package pins. */
export interface DesktopChannel {
  /** Product names for the zh and en interface locales. */
  readonly brand: DesktopChannelBrand
  /** `company-id` request header every phone-login and billing request carries. */
  readonly companyId: string
  /** Reverse-DNS app id; channels stay data-directory isolated. */
  readonly appId: string
  /** `resources/` subdirectory holding this channel's icons, or null for the repository root. */
  readonly iconDir: string | null
  /** `installer/assets/` subdirectory holding this channel's artwork, or null for the repository root. */
  readonly installerDir: string | null
  /** In-UI brand mark the client renders: `'bitmap'` pins the channel's square logo bitmap, `'svg-fish'` renders the original DeepSeek fish SVG. */
  readonly markKind: 'svg-fish' | 'bitmap'
  /** Windows code-signing publisher string. */
  readonly winPublisher: string
  /** Windows code-signing certificate thumbprint, or null when the channel pins no registry identity. */
  readonly winThumbprint: string | null
  /** Artifact-name marker after the architecture segment; the registry decides per channel. */
  readonly artifactSuffix: string
}

/** Channel id a build pins, keyed by its Shengyun `company-id`. */
export const DESKTOP_CHANNELS: Readonly<Record<string, DesktopChannel>>

/** The channel an unset `DSH_CHANNEL` builds: the principal Shengyun channel. */
export const DEFAULT_DESKTOP_CHANNEL: '1002'

/**
 * Resolve the channel a build pins; an unset or empty variable means the default.
 * @param env - environment to read `DSH_CHANNEL` from; defaults to `process.env`.
 * @returns the selected channel id.
 */
export function resolveDesktopChannel(env?: { DSH_CHANNEL?: string | undefined }): string

/**
 * Resolve one channel's pinned values.
 * @param channel - channel id from `resolveDesktopChannel`.
 * @returns the registry entry.
 */
export function desktopChannel(channel: string): DesktopChannel

/**
 * Overlay one channel's pinned release settings onto the packaging environment.
 * @param environment - packaging environment carrying `DSH_CHANNEL`.
 * @returns environment with the channel's release settings applied.
 */
export function applyDesktopChannelEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv
