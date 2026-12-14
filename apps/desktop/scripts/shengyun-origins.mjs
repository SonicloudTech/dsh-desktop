/**
 * Shengyun user-backend origins by environment — the single packaging-time
 * source both builds pin into the staged bundle. The production entry equals
 * phone-login's in-source default (`SHENGYUN_PRODUCTION_ORIGIN`); the locked
 * equality in tests fails the build when either spelling drifts.
 */

/** Bundle entries whose `config.baseURL` receives the selected origin. */
export const SHENGYUN_BUNDLE_ENTRIES = [
  '@deepseek-ai/dsh-phone-login',
  '@deepseek-ai/dsh-billing',
]

/** The origin each environment pins into the staged bundle. */
export const SHENGYUN_ORIGINS = {
  test: 'https://harness.sonicrhino.cc',
  production: 'https://harnessmaster.sonicrhino.cc',
}

/**
 * Resolve the environment a build pins; an unset variable means production so
 * a default build can never land on the test backend. Any other value fails
 * loud rather than silently building against the wrong origin.
 * @param {{ DSH_SHENGYUN_ENV?: string | undefined }} env Environment to read `DSH_SHENGYUN_ENV` from; defaults to `process.env`.
 * @returns {'test' | 'production'} The selected environment.
 */
export function resolveShengyunEnvironment(env = process.env) {
  const value = env.DSH_SHENGYUN_ENV
  if (value === undefined || value === '') return 'production'
  if (value === 'test' || value === 'production') return value
  throw new Error(`DSH_SHENGYUN_ENV must be test or production (current: ${value})`)
}

/**
 * Splice the selected origin and channel id into the staged `cordis.patch.yml`
 * lines as each entry's config block. The splice is textual because the bundle
 * file carries `!!js` tags a plain YAML re-serialization would drop. Each anchor
 * must match exactly one entry and the target must not already carry config,
 * mirroring the deploy-overlay guards.
 * @param {readonly string[]} lines Staged `cordis.patch.yml` lines.
 * @param {string} origin The origin every `SHENGYUN_BUNDLE_ENTRIES` entry receives.
 * @param {string} companyId The `company-id` channel every entry pins.
 * @returns {string[]} The patched lines.
 */
export function spliceShengyunOrigins(lines, origin, companyId) {
  if (typeof companyId !== 'string' || !/^\d+$/u.test(companyId)) {
    throw new Error(`desktop runtime: shengyun companyId must be a numeric channel id (current: ${JSON.stringify(companyId)})`)
  }
  const patched = [...lines]
  for (const entryName of SHENGYUN_BUNDLE_ENTRIES) {
    const anchor = `      name: '${entryName}'`
    const at = patched.indexOf(anchor)
    if (at < 0 || patched.indexOf(anchor, at + 1) >= 0) {
      throw new Error(`desktop runtime: shengyun anchor must match exactly one entry (${entryName})`)
    }
    const next = patched.slice(at + 1).find(line => line.trim() !== '' && !line.trimStart().startsWith('#'))
    if (next !== undefined && next.trimStart().startsWith('config:')) {
      throw new Error(`desktop runtime: shengyun target already carries config (${entryName})`)
    }
    // The schema pins companyId as a string; an unquoted YAML scalar would load as a number and fail plugin activation.
    patched.splice(at + 1, 0, '      config:', `        baseURL: ${origin}`, `        companyId: '${companyId}'`)
  }
  return patched
}
