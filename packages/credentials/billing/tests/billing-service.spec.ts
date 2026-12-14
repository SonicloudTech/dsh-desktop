/** The session gate: billing calls need only the login token; purchase endpoints take their device SN explicitly. */
import { describe, expect, it } from 'vitest'
import { tokenOf } from '../src/index.ts'

describe('tokenOf', () => {
  it('passes any live token through without inspecting the device SN', () => {
    expect(tokenOf('mouse_x.sig')).toEqual({ ok: true, value: 'mouse_x.sig' })
  })

  it('fails as no-session while signed out', () => {
    expect(tokenOf(undefined)).toEqual({ ok: false, failure: { kind: 'no-session' } })
  })
})
