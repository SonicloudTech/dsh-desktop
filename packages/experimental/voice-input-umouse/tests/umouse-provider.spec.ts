import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { registerUmouseProvider } from '../src/umouse-provider'
import { UMOUSE_PROVIDER } from '../src/cloud-config'

async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  return ctx
}

const bearerToken = async (): Promise<string | undefined> => 'mouse_TEST'

describe('registerUmouseProvider', () => {
  it('serves the initial catalog through the registered route', async () => {
    const ctx = await setup()
    registerUmouseProvider(ctx, { origin: 'https://gw.example', models: [{ id: 'm1', name: 'One' }] }, bearerToken)
    expect(ctx.llm.listProviders().map(provider => provider.id)).toContain(UMOUSE_PROVIDER)
    await expect(ctx.llm.listModels(UMOUSE_PROVIDER)).resolves.toEqual([
      { provider: UMOUSE_PROVIDER, id: 'm1', name: 'One' },
    ])
  })

  it('registers dormant with an empty initial catalog', async () => {
    const ctx = await setup()
    registerUmouseProvider(ctx, { origin: 'https://gw.example', models: [] }, bearerToken)
    await expect(ctx.llm.listModels(UMOUSE_PROVIDER)).resolves.toEqual([])
  })

  it('swaps the catalog in place and re-emits adapter topology', async () => {
    const ctx = await setup()
    const handle = registerUmouseProvider(ctx, { origin: 'https://gw.example', models: [] }, bearerToken)
    const updates = vi.fn()
    ctx.on('llm/adapters-updated', updates)
    handle.update('https://next.example', [{ id: 'm2' }])
    expect(updates).toHaveBeenCalledTimes(1)
    await expect(ctx.llm.listModels(UMOUSE_PROVIDER)).resolves.toHaveLength(1)
  })

  it('dedupes a duplicate call name at registration', async () => {
    const ctx = await setup()
    registerUmouseProvider(ctx, {
      origin: 'https://gw.example',
      models: [{ id: 'm1', name: 'One' }, { id: 'm1', name: 'One again' }, { id: 'm2' }],
    }, bearerToken)
    await expect(ctx.llm.listModels(UMOUSE_PROVIDER)).resolves.toHaveLength(2)
  })

  it('dedupes on a hot swap, keeping the first occurrence per call name', async () => {
    const ctx = await setup()
    const handle = registerUmouseProvider(ctx, { origin: 'https://gw.example', models: [] }, bearerToken)
    handle.update('https://gw.example', [{ id: 'a', name: 'First' }, { id: 'b' }, { id: 'a', name: 'Later duplicate' }])
    const models = await ctx.llm.listModels(UMOUSE_PROVIDER)
    expect(models.map(model => model.id)).toEqual(['a', 'b'])
    expect(models[0]?.name).toBe('First')
  })

  it('leaves the serving route untouched when an update is invalid', async () => {
    const ctx = await setup()
    const handle = registerUmouseProvider(ctx, { origin: 'https://gw.example', models: [{ id: 'm1' }] }, bearerToken)
    expect(() => { handle.update('not a url', [{ id: 'm2' }]) }).toThrow()
    expect(() => { handle.update('https://next.example', []) }).toThrow()
    await expect(ctx.llm.listModels(UMOUSE_PROVIDER)).resolves.toEqual([
      { provider: UMOUSE_PROVIDER, id: 'm1', name: 'm1' },
    ])
  })

  it('rejects an invalid initial origin at registration', async () => {
    const ctx = await setup()
    expect(() => registerUmouseProvider(ctx, { origin: 'not a url', models: [] }, bearerToken)).toThrow()
    expect(ctx.llm.listProviders().map(provider => provider.id)).not.toContain(UMOUSE_PROVIDER)
  })
})
