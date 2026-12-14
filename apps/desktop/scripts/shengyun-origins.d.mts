/** Bundle entries whose `config.baseURL` receives the selected origin. */
export const SHENGYUN_BUNDLE_ENTRIES: readonly ['@deepseek-ai/dsh-phone-login', '@deepseek-ai/dsh-billing']

/** The origin each environment pins into the staged bundle. */
export const SHENGYUN_ORIGINS: Readonly<{ test: 'https://harness.sonicrhino.cc'; production: 'https://harnessmaster.sonicrhino.cc' }>

/** A Shengyun environment a build can pin. */
export type ShengyunEnvironment = keyof typeof SHENGYUN_ORIGINS

/**
 * Resolve the environment a build pins; an unset variable means production.
 * @param env - environment to read `DSH_SHENGYUN_ENV` from; defaults to `process.env`.
 * @returns the selected environment.
 */
export function resolveShengyunEnvironment(env?: { DSH_SHENGYUN_ENV?: string | undefined }): ShengyunEnvironment

/**
 * Splice the selected origin and channel id into the staged `cordis.patch.yml` lines.
 * @param lines - staged `cordis.patch.yml` lines.
 * @param origin - the origin every `SHENGYUN_BUNDLE_ENTRIES` entry receives.
 * @param companyId - the `company-id` channel every entry pins.
 * @returns the patched lines.
 */
export function spliceShengyunOrigins(lines: readonly string[], origin: string, companyId: string): string[]
