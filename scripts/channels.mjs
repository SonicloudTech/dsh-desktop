/**
 * Shengyun distribution channels — the single packaging-time source for every
 * channel-varying product surface: brand names, artifact naming, icons,
 * installer artwork, the `company-id` request header, the desktop app id, and
 * the Windows signing identity. One built package belongs to exactly one
 * channel (`DSH_CHANNEL`, default {@link DEFAULT_DESKTOP_CHANNEL}); channels
 * are mutually exclusive per machine, so the `dsh` URL scheme stays shared.
 */

/** Channel-varying values one built package pins. */
export const DESKTOP_CHANNELS = {
  '1015': {
    brand: { zh: '贸号Harness', en: 'MaoHao Harness' },
    companyId: '1015',
    appId: 'com.deepseek.harness',
    iconDir: null,
    installerDir: null,
    markKind: 'bitmap',
    winPublisher: '深圳贸号科技有限公司',
    winThumbprint: 'D94D09F9E8F67AF9C59A4A93FC6CC237EACE54BB',
    artifactSuffix: '',
  },
  '1002': {
    brand: { zh: 'DSH Mouse', en: 'DSH Mouse' },
    companyId: '1002',
    appId: 'com.dsh.mouse',
    iconDir: 'channels/1002',
    installerDir: 'channels/1002',
    markKind: 'svg-fish',
    winPublisher: '安徽声云智能科技有限公司',
    winThumbprint: 'DE519E5B1DB77542BE5DCDD36864A8F79E31E3AA',
    artifactSuffix: '-ch1002',
  },
}

/** The channel an unset `DSH_CHANNEL` builds: the principal Shengyun channel. */
export const DEFAULT_DESKTOP_CHANNEL = '1002'

/**
 * Resolve the channel a build pins; an unset or empty variable means
 * {@link DEFAULT_DESKTOP_CHANNEL}. Any other value fails loud rather than
 * silently building an unknown channel's brand.
 * @param env - environment to read `DSH_CHANNEL` from; defaults to `process.env`.
 * @returns the selected channel id.
 */
export function resolveDesktopChannel(env = process.env) {
  const value = env.DSH_CHANNEL
  if (value === undefined || value === '') return DEFAULT_DESKTOP_CHANNEL
  if (!Object.prototype.hasOwnProperty.call(DESKTOP_CHANNELS, value)) {
    throw new Error(`DSH_CHANNEL must be one of ${Object.keys(DESKTOP_CHANNELS).join(', ')} (current: ${value})`)
  }
  return value
}

/**
 * Resolve one channel's pinned values.
 * @param channel - channel id from {@link resolveDesktopChannel}.
 * @returns the registry entry; the caller owns fail-loud id validation.
 */
export function desktopChannel(channel) {
  const entry = DESKTOP_CHANNELS[channel]
  if (entry === undefined) {
    throw new Error(`desktop channel: unknown channel ${channel}`)
  }
  return entry
}

/**
 * Overlay one channel's pinned release settings onto the packaging
 * environment. The registry owns the app id and the Windows signing identity
 * for every registered channel; a null thumbprint means the channel has no
 * registry identity, and Windows packaging of such a non-default channel
 * fails loud instead of silently signing with another channel's certificate.
 * @param {NodeJS.ProcessEnv} environment Packaging environment carrying `DSH_CHANNEL`.
 * @returns {NodeJS.ProcessEnv} Environment with the channel's release settings applied.
 */
export function applyDesktopChannelEnvironment(environment) {
  const channelId = resolveDesktopChannel(environment)
  const channel = desktopChannel(channelId)
  const next = {
    ...environment,
    DSH_DESKTOP_APP_ID: channel.appId,
    DSH_DESKTOP_PRODUCT_NAME: channel.brand.zh,
  }
  const platform = environment.DSH_DESKTOP_TARGET_PLATFORM ?? process.platform
  if (channel.winThumbprint !== null && channel.winPublisher !== null) {
    next.DSH_DESKTOP_SIMPLYSIGN_THUMBPRINT = channel.winThumbprint
    next.DSH_DESKTOP_SIMPLYSIGN_PUBLISHER = channel.winPublisher
  } else if (channelId !== DEFAULT_DESKTOP_CHANNEL && platform === 'win32') {
    throw new Error(`desktop channel: channel ${channelId} pins no Windows signing identity; fill winThumbprint and winPublisher in scripts/channels.mjs`)
  }
  return next
}
