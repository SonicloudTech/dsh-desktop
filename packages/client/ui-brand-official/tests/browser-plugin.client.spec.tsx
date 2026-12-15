// @vitest-environment jsdom
import { Context, Service } from '@deepseek-ai/cordis'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { NS, type BrandOfficialKey } from '../src/client/locales.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply, inject } from '../src/client/index.ts'
import { OfficialBrandMark, OfficialBrandName } from '../src/client/Brand.tsx'
import { en, zh } from '../src/client/locales.ts'
import { apply as hostApply } from '../src/index.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

const HOLES = [
  'sidebar.brand.mark',
  'sidebar.brand.name',
] as const

const HERO_HOLE = 'conversation.hero.brand.mark'

/** Register-only locale runtime stub for the plugin's dictionary registration. */
class LocaleStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'locale')
  }
  register(): () => void { return () => {} }
}

async function bench(declare = true) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  await ctx.plugin(LocaleStub).await()
  const slots = ctx.get('slots') as SlotRegistry
  const declareHoles = () => slots.register({
    name: 'root',
    children: Object.fromEntries([...HOLES, HERO_HOLE].map(name => [name, { kind: 'single', scope: 'root' }])),
  } as never, () => null)
  const disposeHoles = declare ? declareHoles() : undefined
  return { ctx, slots, declareHoles, disposeHoles }
}

describe('official browser-brand plugin', () => {
  it('keeps the host Loader entry inert', () => {
    expect(hostApply).not.toThrow()
  })

  it('declares only the slot and locale services it uses', () => {
    expect(inject).toEqual(['slots', 'locale'])
  })

  it('fills the brand slots in every build profile; this fork ships one brand', async () => {
    vi.stubEnv('DSH_CLIENT_BUILD_PROFILE', 'local')
    const subject = await bench()
    await subject.ctx.plugin({ inject: [...inject], apply }).await()
    for (const hole of HOLES) expect(subject.slots.entries(hole)).toHaveLength(1)
  })

  it('fills declarations before or after apply and removes every occupant on teardown', async () => {
    vi.stubEnv('DSH_CLIENT_BUILD_PROFILE', 'official')
    const before = await bench()
    const fiber = before.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(1)

    before.disposeHoles?.()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(0)
    before.declareHoles()
    await Promise.resolve()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(1)

    await fiber.dispose()
    for (const hole of HOLES) expect(before.slots.entries(hole)).toHaveLength(0)

    const after = await bench(false)
    await after.ctx.plugin({ inject: [...inject], apply }).await()
    for (const hole of HOLES) expect(after.slots.entries(hole)).toHaveLength(0)
    after.declareHoles()
    await Promise.resolve()
    for (const hole of HOLES) expect(after.slots.entries(hole)).toHaveLength(1)
  })

  it('fills the conversation hero mark with the product logo in official builds', async () => {
    vi.stubEnv('DSH_CLIENT_BUILD_PROFILE', 'official')
    const subject = await bench()
    await subject.ctx.plugin({ inject: [...inject], apply }).await()
    expect(subject.slots.entries(HERO_HOLE)).toHaveLength(1)
  })

  it('renders the official name and the pinned square bitmap mark at both requested sizes', () => {
    const seat = (dict: Record<BrandOfficialKey, string>): PropsLocale<typeof NS>['t'] =>
      ((key: BrandOfficialKey) => dict[key]) as PropsLocale<typeof NS>['t']
    const zhName = render(<OfficialBrandName t={seat(zh)} />)
    expect(zhName.container.textContent).toBe('DSH Mouse')
    zhName.unmount()
    const enName = render(<OfficialBrandName t={seat(en)} />)
    expect(enName.container.textContent).toBe('DSH Mouse')
    enName.unmount()

    vi.stubEnv('DSH_CLIENT_MARK_KIND', 'bitmap')
    const mark = render(<OfficialBrandMark size={34} />)
    expect(mark.container.querySelector('img')?.getAttribute('width')).toBe('34')
    mark.rerender(<OfficialBrandMark size={24} />)
    expect(mark.container.querySelector('img')?.getAttribute('width')).toBe('24')
  })

  it('renders the original DeepSeek fish mark by default and when the channel selects the svg-fish kind', () => {
    const mark = render(<OfficialBrandMark size={24} />)
    expect(mark.container.querySelector('svg')).not.toBeNull()
    expect(mark.container.querySelector('img')).toBeNull()
    mark.rerender(<OfficialBrandMark size={34} />)
    expect(mark.container.querySelector('svg')).not.toBeNull()
    mark.unmount()

    vi.stubEnv('DSH_CLIENT_MARK_KIND', 'svg-fish')
    const selected = render(<OfficialBrandMark size={24} />)
    expect(selected.container.querySelector('svg')).not.toBeNull()
    expect(selected.container.querySelector('img')).toBeNull()
  })
})
