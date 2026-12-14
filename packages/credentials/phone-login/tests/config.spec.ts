/** Deployment configuration defaults: the channel header and origin every request carries. */
import { describe, expect, it } from 'vitest'
import { Config, SHENGYUN_PRODUCTION_ORIGIN } from '../src/index.ts'

describe('phone-login Config', () => {
  it('defaults to the production Shengyun origin, the 1002 channel, and a 60s cooldown', () => {
    expect(Config({}).baseURL).toBe(SHENGYUN_PRODUCTION_ORIGIN)
    expect(Config({}).companyId).toBe('1002')
    expect(Config({}).resendCooldownSeconds).toBe(60)
  })
})
