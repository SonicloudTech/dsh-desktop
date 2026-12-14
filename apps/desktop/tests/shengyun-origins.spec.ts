/**
 * Shengyun environment wiring: the packaging origins table stays equal to the
 * in-source production default, the environment resolver fails loud on
 * unknown values, and the bundle splice lands config on both entries.
 */
import { describe, expect, it } from 'vitest'
import { Config as PhoneLoginConfig, SHENGYUN_COMPANY_ID, SHENGYUN_PRODUCTION_ORIGIN } from '@deepseek-ai/dsh-phone-login'
import { Config as BillingConfig } from '@deepseek-ai/dsh-billing'
import { FALLBACK_ORIGIN } from '@deepseek-ai/dsh-experimental-voice-input-umouse'
import {
  SHENGYUN_BUNDLE_ENTRIES, SHENGYUN_ORIGINS, resolveShengyunEnvironment, spliceShengyunOrigins,
} from '../scripts/shengyun-origins.mjs'

describe('shengyun origins consistency', () => {
  it('packaging production entry equals every in-source default', () => {
    expect(SHENGYUN_ORIGINS.production).toBe(SHENGYUN_PRODUCTION_ORIGIN)
    expect(PhoneLoginConfig({}).baseURL).toBe(SHENGYUN_ORIGINS.production)
    expect(BillingConfig({}).baseURL).toBe(SHENGYUN_ORIGINS.production)
    expect(FALLBACK_ORIGIN).toBe(SHENGYUN_ORIGINS.production)
  })

  it('keeps the two environments distinct origins', () => {
    expect(SHENGYUN_ORIGINS.test).not.toBe(SHENGYUN_ORIGINS.production)
  })

  it('both packages default to the one channel id', () => {
    expect(PhoneLoginConfig({}).companyId).toBe(SHENGYUN_COMPANY_ID)
    expect(BillingConfig({}).companyId).toBe(SHENGYUN_COMPANY_ID)
  })
})

describe('resolveShengyunEnvironment', () => {
  it('treats an unset or empty variable as production', () => {
    expect(resolveShengyunEnvironment({})).toBe('production')
    expect(resolveShengyunEnvironment({ DSH_SHENGYUN_ENV: '' })).toBe('production')
  })

  it('accepts both named environments', () => {
    expect(resolveShengyunEnvironment({ DSH_SHENGYUN_ENV: 'test' })).toBe('test')
    expect(resolveShengyunEnvironment({ DSH_SHENGYUN_ENV: 'production' })).toBe('production')
  })

  it('fails loud on an unknown value', () => {
    expect(() => resolveShengyunEnvironment({ DSH_SHENGYUN_ENV: 'staging' })).toThrow(/DSH_SHENGYUN_ENV/)
  })
})

describe('spliceShengyunOrigins', () => {
  const bundleLines = [
    '# loader patch entries',
    '    - id: phone-login',
    "      name: '@deepseek-ai/dsh-phone-login'",
    '    # Phone-login Remote namespace for the desktop welcome bridge.',
    '    - id: billing',
    "      name: '@deepseek-ai/dsh-billing'",
  ]

  it('lands a config block on both entries', () => {
    const patched = spliceShengyunOrigins(bundleLines, SHENGYUN_ORIGINS.test, SHENGYUN_COMPANY_ID)
    expect(patched).toEqual([
      '# loader patch entries',
      '    - id: phone-login',
      "      name: '@deepseek-ai/dsh-phone-login'",
      '      config:',
      `        baseURL: ${SHENGYUN_ORIGINS.test}`,
      `        companyId: '${SHENGYUN_COMPANY_ID}'`,
      '    # Phone-login Remote namespace for the desktop welcome bridge.',
      '    - id: billing',
      "      name: '@deepseek-ai/dsh-billing'",
      '      config:',
      `        baseURL: ${SHENGYUN_ORIGINS.test}`,
      `        companyId: '${SHENGYUN_COMPANY_ID}'`,
    ])
  })

  it('fails loud when the channel id is not numeric', () => {
    expect(() => spliceShengyunOrigins(bundleLines, SHENGYUN_ORIGINS.test, 'shengyun')).toThrow(/numeric channel id/)
  })

  it('fails loud when an anchor is missing', () => {
    expect(() => spliceShengyunOrigins(['      name: \'@deepseek-ai/dsh-phone-login\''], SHENGYUN_ORIGINS.test, SHENGYUN_COMPANY_ID))
      .toThrow(/exactly one entry.*billing/)
  })

  it('fails loud when a target already carries config', () => {
    const configured = [...bundleLines.slice(0, 3), '      config:', '        baseURL: https://example.test']
    expect(() => spliceShengyunOrigins(configured, SHENGYUN_ORIGINS.test, SHENGYUN_COMPANY_ID)).toThrow(/already carries config/)
  })

  it('covers exactly the user-backend entries', () => {
    expect([...SHENGYUN_BUNDLE_ENTRIES].sort()).toEqual(['@deepseek-ai/dsh-billing', '@deepseek-ai/dsh-phone-login'])
  })
})
