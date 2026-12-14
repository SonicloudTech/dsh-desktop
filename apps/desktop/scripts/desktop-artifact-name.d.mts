/** Fixed leading segment of every Desktop installer artifact name: the channel's product name, shared by both platforms. */
export function desktopArtifactBrand(environment: { DSH_SHENGYUN_ENV?: string | undefined; DSH_CHANNEL?: string | undefined }): string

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
export function desktopArtifactBase(version: string, os: string, arch: string, environment: { DSH_SHENGYUN_ENV?: string | undefined; DSH_CHANNEL?: string | undefined }, unsigned: boolean): string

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
export function desktopArtifactName(version: string, os: string, arch: string, ext: string, environment: { DSH_SHENGYUN_ENV?: string | undefined; DSH_CHANNEL?: string | undefined }, unsigned: boolean): string

/**
 * electron-builder `artifactName` template that expands to the same names as
 * {@link desktopArtifactName}; `${version}`, `${os}`, `${arch}`, and `${ext}`
 * stay literal for electron-builder to expand.
 * @param environment - Build environment selecting the Shengyun environment and the channel.
 * @param unsigned - Whether the artifact carries the unsigned marker; only Windows builds do.
 * @returns The template for the electron-builder configuration.
 */
export function desktopArtifactNameTemplate(environment: { DSH_SHENGYUN_ENV?: string | undefined; DSH_CHANNEL?: string | undefined }, unsigned: boolean): string

/**
 * Unanchored artifact-name pattern whose `version` group matches this channel's
 * installers; build-version discovery uses it over bucket and directory listings.
 * @param environment - Build environment selecting the Shengyun environment and the channel.
 * @returns The pattern matching every name `desktopArtifactName` can produce.
 */
export function desktopArtifactVersionPattern(environment: { DSH_SHENGYUN_ENV?: string | undefined; DSH_CHANNEL?: string | undefined }): RegExp
