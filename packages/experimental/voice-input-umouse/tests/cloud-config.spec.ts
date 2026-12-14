import { describe, expect, it } from 'vitest'
import {
  fetchModelConfig,
  provisionForSn,
  shouldRetryProvision,
  UMOUSE_PROVIDER,
  type ModelConfig,
  type ProvisionFetches,
  type ProvisionSinks,
  type ProvisionStatus,
} from '../src/cloud-config'

function recordingSinks() {
  const calls: Array<{ kind: 'route' | 'default'; a: string; b: string }> = []
  const sinks: ProvisionSinks = {
    applyModelRoute: (baseURL, models) => {
      calls.push({ kind: 'route', a: baseURL, b: models.map(model => model.id).join(',') })
    },
    setDefaultModel: async (provider, model) => {
      calls.push({ kind: 'default', a: provider, b: model })
    },
  }
  return { calls, sinks }
}

const catalog: ModelConfig = { models: [{ id: 'm1' }, { id: 'm2' }], baseURL: 'https://gw' }
const fetchesWith = (
  model: Promise<ModelConfig | undefined> = Promise.resolve(catalog),
): ProvisionFetches => ({
  fetchModelConfig: () => model,
})

describe('dormant default fetches', () => {
  it('leaves the model catalog undefined while no session or service exists', async () => {
    expect(await fetchModelConfig('SN1')).toBeUndefined()
  })

})

describe('shouldRetryProvision', () => {
  it('retries transient failures and waits on terminal ones', () => {
    expect(shouldRetryProvision('获取失败：网络不可达')).toBe(true)
    expect(shouldRetryProvision('获取失败：登录令牌已失效，等待续期后重试')).toBe(true)
    expect(shouldRetryProvision('获取失败：模型列表为空')).toBe(true)
    expect(shouldRetryProvision('未登录或服务不可用：保持当前模型路由')).toBe(false)
    expect(shouldRetryProvision('获取失败：SN 未登记（SN1）')).toBe(false)
  })
})

describe('provisionForSn', () => {
  it('lands the route swap, default model, and reports ok', async () => {
    const { calls, sinks } = recordingSinks()
    const statuses: ProvisionStatus[] = []
    await provisionForSn('SN1', {}, sinks, s => statuses.push(s), fetchesWith())
    expect(calls).toContainEqual({ kind: 'route', a: 'https://gw', b: 'm1,m2' })
    expect(calls).toContainEqual({ kind: 'default', a: UMOUSE_PROVIDER, b: 'm1' })
    expect(statuses).toHaveLength(1)
    expect(statuses[0]).toMatchObject({ half: 'model', state: 'ok' })
  })

  it('swaps the route before switching the default model', async () => {
    const { calls, sinks } = recordingSinks()
    await provisionForSn('SN1', {}, sinks, () => {}, fetchesWith())
    const kinds = calls.map(call => call.kind)
    expect(kinds.indexOf('route')).toBeLessThan(kinds.indexOf('default'))
  })

  it('keeps the current route and reports not-signed-in while no session exists', async () => {
    const { calls, sinks } = recordingSinks()
    const statuses: ProvisionStatus[] = []
    await provisionForSn('SN1', {}, sinks, s => statuses.push(s), fetchesWith(Promise.resolve(undefined)))
    expect(calls).toHaveLength(0)
    expect(statuses).toHaveLength(1)
    expect(statuses[0]).toMatchObject({ half: 'model', state: 'failed' })
    expect(statuses[0]?.detail).toContain('未登录')
  })

  it('reports model failed when the route swap rejects, leaving later sinks unlanded', async () => {
    const sinks: ProvisionSinks = {
      applyModelRoute: () => { throw new Error('bad gateway url') },
      setDefaultModel: async () => { throw new Error('must not run') },
    }
    const statuses: ProvisionStatus[] = []
    await provisionForSn('SN1', {}, sinks, s => statuses.push(s), fetchesWith())
    expect(statuses.find(s => s.half === 'model')?.state).toBe('failed')
  })

  it('prefers local overrides for catalog and origin', async () => {
    const { calls, sinks } = recordingSinks()
    await provisionForSn('SN1', { models: [{ id: 'local-model' }], baseURL: 'https://local' }, sinks, () => {}, fetchesWith())
    expect(calls).toContainEqual({ kind: 'route', a: 'https://local', b: 'local-model' })
    expect(calls).toContainEqual({ kind: 'default', a: UMOUSE_PROVIDER, b: 'local-model' })
  })

  it('treats empty schema-materialized overrides ([] and "") as absent', async () => {
    const { calls, sinks } = recordingSinks()
    const statuses: ProvisionStatus[] = []
    await provisionForSn('SN1', { models: [], baseURL: '' }, sinks, s => statuses.push(s), fetchesWith())
    expect(calls).toContainEqual({ kind: 'default', a: UMOUSE_PROVIDER, b: 'm1' })
    expect(statuses.find(s => s.half === 'model')?.state).toBe('ok')
  })

  it('reports model failed when the catalog is empty', async () => {
    const { sinks } = recordingSinks()
    const statuses: ProvisionStatus[] = []
    await provisionForSn('SN1', {}, sinks, s => statuses.push(s), fetchesWith(Promise.resolve({ models: [], baseURL: 'https://x' })))
    expect(statuses.find(s => s.half === 'model')?.state).toBe('failed')
  })

  it('reports model failed with the thrown reason and lands nothing', async () => {
    const { calls, sinks } = recordingSinks()
    const statuses: ProvisionStatus[] = []
    await provisionForSn('SN1', {}, sinks, s => statuses.push(s), fetchesWith(Promise.reject(new Error('SN 未登记（SN1）'))))
    expect(statuses.find(s => s.half === 'model')?.state).toBe('failed')
    expect(statuses.find(s => s.half === 'model')?.detail).toContain('SN 未登记')
    expect(calls).toHaveLength(0)
  })
})
