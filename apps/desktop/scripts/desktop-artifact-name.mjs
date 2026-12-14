import { desktopChannel, resolveDesktopChannel } from '../../../scripts/channels.mjs'
import { resolveShengyunEnvironment } from './shengyun-origins.mjs'

/** Fixed leading segment of every Desktop installer artifact name: the channel's product name, shared by both platforms. */
export function desktopArtifactBrand(environment) {
  return desktopChannel(resolveDesktopChannel(environment)).brand.zh
}

/**
 * Artifact name without its extension: the channel's product name, version, OS, and
 * architecture, then the Shengyun test-environment marker, the channel marker, and
 * the unsigned marker.
 * @param version - Release or build version the artifact carries.
 * @param os - `win` or `mac`.
 * @param arch - `x64` or `arm64`.
 * @param environment - Build environment selecting the Shengyun environment and the channel.
 * @param unsigned - Whether the artifact carries the unsigned marker; only Windows builds do.
 * @returns The name every extension of this artifact starts with.
 */
export function desktopArtifactBase(version, os, arch, environment, unsigned) {
  const channel = desktopChannel(resolveDesktopChannel(environment))
  const test = resolveShengyunEnvironment(environment) === 'test' ? '-test' : ''
  return `${channel.brand.zh}-${version}-${os}-${arch}${test}${channel.artifactSuffix}${unsigned ? '-unsigned' : ''}`
}

/**
 * File name electron-builder writes for one artifact.
 * @param version - Release or build version the artifact carries.
 * @param os - `win` or `mac`.
 * @param arch - `x64` or `arm64`.
 * @param ext - File extension without its dot.
 * @param environment - Build environment selecting the Shengyun environment and the channel.
 * @param unsigned - Whether the artifact carries the unsigned marker; only Windows builds do.
 * @returns The artifact file name.
 */
export function desktopArtifactName(version, os, arch, ext, environment, unsigned) {
  return `${desktopArtifactBase(version, os, arch, environment, unsigned)}.${ext}`
}

/**
 * electron-builder `artifactName` template that expands to the same names as
 * {@link desktopArtifactName}; `${version}`, `${os}`, `${arch}`, and `${ext}`
 * stay literal for electron-builder to expand.
 * @param environment - Build environment selecting the Shengyun environment and the channel.
 * @param unsigned - Whether the artifact carries the unsigned marker; only Windows builds do.
 * @returns The template for the electron-builder configuration.
 */
export function desktopArtifactNameTemplate(environment, unsigned) {
  return `${desktopArtifactBase('${version}', '${os}', '${arch}', environment, unsigned)}.\${ext}`
}

/**
 * Unanchored artifact-name pattern whose `version` group matches this channel's
 * installers; build-version discovery uses it over bucket and directory listings.
 * @param environment - Build environment selecting the Shengyun environment and the channel.
 * @returns The pattern matching every name {@link desktopArtifactName} can produce.
 */
export function desktopArtifactVersionPattern(environment) {
  const channel = desktopChannel(resolveDesktopChannel(environment))
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(
    String.raw`(?:^|/)${escape(channel.brand.zh)}-(?<version>.+)-(?:mac|win)-(?:arm64|x64)` +
      `(?:-test)?${escape(channel.artifactSuffix)}(?:-unsigned)?\.(?:exe|dmg|zip)$`, 'u')
}
