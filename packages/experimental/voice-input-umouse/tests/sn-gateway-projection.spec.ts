import { describe, expect, it } from 'vitest'
import type { PhoneLoginSnModelsResult } from '@deepseek-ai/dsh-phone-login'
import {
  decideDefaultOverride, DEFAULT_SN_GATEWAY_EXCLUDE, projectSnGateway, projectSnGatewayRoute, removeSnGatewayRoute,
  SN_GATEWAY_CREDENTIAL, SN_GATEWAY_PROVIDER, type SnDefaultSelection, type SnGatewaySinks,
} from '../src/sn-gateway-projection.ts'

/** Recorded sink calls, in call order, for ordering assertions. */
function makeSinks(options: {
  token?: string
  result?: PhoneLoginSnModelsResult
  credentialService?: boolean
  defaultSelection?: SnDefaultSelection
  providerRoutes?: readonly string[]
  defaultWriteError?: Error
}): { sinks: SnGatewaySinks; calls: string[] } {
  const calls: string[] = []
  const sinks: SnGatewaySinks = {
    accessToken: async () => {
      calls.push('access')
      return options.token
    },
    getSnModels: async () => {
      calls.push('catalog')
      return options.result ?? { ok: false, reason: 'network' }
    },
    putProfile: async (profile) => {
      calls.push(`put:${profile.models.length}:${profile.baseURL}:${profile.apiKeyEnv}`)
    },
    dropProfile: async () => {
      calls.push('drop')
    },
    readDefaultSelection: async () => {
      calls.push('readDefault')
      return options.defaultSelection ?? { provider: SN_GATEWAY_PROVIDER, model: 'glm-5.2' }
    },
    listProviderRoutes: async () => {
      calls.push('listRoutes')
      return options.providerRoutes ?? [SN_GATEWAY_PROVIDER]
    },
    listRouteModels: async (provider) => {
      calls.push(`listModels:${provider}`)
      return provider === SN_GATEWAY_PROVIDER ? ['glm-5.2'] : ['other-model']
    },
    setDefaultModel: async (provider, model, reasoningEffort) => {
      calls.push(`default:${provider}/${model}${reasoningEffort === undefined ? '' : `@${reasoningEffort}`}`)
      if (options.defaultWriteError !== undefined) throw options.defaultWriteError
    },
    setCredential: async (token) => {
      calls.push(`set:${token}`)
      return options.credentialService !== false
    },
    unsetCredential: async () => {
      calls.push('unset')
      return options.credentialService !== false
    },
  }
  return { sinks, calls }
}

const ROWS = [
  { id: 'glm-5.2', name: '智谱大模型', reasoning: 1, reasoningEfforts: ['off', 'low', 'medium', 'high'] },
  { id: 'deepseek-v4-flash-0731', name: 'DeepSeek-V4', reasoning: 0, reasoningEfforts: [] as string[] },
  { id: 'qwen3-tts-flash-realtime', name: '通义千问TTS' },
]

describe('projectSnGateway', () => {
  it('maps rows onto the anthropic-messages gateway profile', () => {
    expect(projectSnGateway(ROWS, 'https://harness.sonicrhino.cc/api', DEFAULT_SN_GATEWAY_EXCLUDE, 131072)).toEqual({
      apiKeyEnv: SN_GATEWAY_CREDENTIAL,
      displayName: '声云模型',
      api: 'anthropic-messages',
      baseURL: 'https://harness.sonicrhino.cc/api',
      defaultMaxTokens: 131072,
      thinkingBudgets: { minimal: 1024, low: 1024, medium: 8192, high: 32768 },
      models: [
        { id: 'glm-5.2', name: '智谱大模型', reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' } },
        { id: 'deepseek-v4-flash-0731', name: 'DeepSeek-V4', reasoningEfforts: false },
      ],
    })
  })

  it('carries contextLength onto contextWindow; 0 and absent inherit the route default', () => {
    const rows = [
      { id: 'm-wide', name: '宽窗', contextLength: 1_048_576 },
      { id: 'm-zero', name: '零值', contextLength: 0 },
      { id: 'm-absent', name: '未配置' },
    ]
    const profile = projectSnGateway(rows, 'https://gw/api', [], 131072)
    const byId = new Map(profile?.models.map(row => [row.id, row]))
    expect(byId.get('m-wide')?.contextWindow).toBe(1_048_576)
    expect(byId.get('m-zero')?.contextWindow).toBeUndefined()
    expect(byId.get('m-absent')?.contextWindow).toBeUndefined()
  })

  it('keeps the first row per duplicate id and drops every excluded id', () => {
    const rows = [
      { id: 'glm-5.2', name: '高权重的智谱' },
      { id: 'glm-5.2', name: '低权重的智谱' },
      { id: 'skip-me', name: '排除项' },
    ]
    expect(projectSnGateway(rows, 'https://gw/api', ['skip-me'], 131072)?.models)
      .toEqual([{ id: 'glm-5.2', name: '高权重的智谱', reasoningEfforts: false }])
  })

  it('declares only the controllable levels a reasoning row offers, dropping off', () => {
    const rows = [{ id: 'qwen-max', name: '千问', reasoning: 1, reasoningEfforts: ['off', 'low', 'high'] }]
    expect(projectSnGateway(rows, 'https://gw/api', [], 131072)?.models)
      .toEqual([{ id: 'qwen-max', name: '千问', reasoningEfforts: { low: 'low', high: 'high' } }])
  })

  it('pins a row non-reasoning when the flag is absent, zero, or offers only unusable levels', () => {
    expect(projectSnGateway([{ id: 'legacy', name: '无能力列' }], 'https://gw/api', [], 131072)?.models)
      .toEqual([{ id: 'legacy', name: '无能力列', reasoningEfforts: false }])
    expect(projectSnGateway([{ id: 'off-only', name: '只标 off', reasoning: 1, reasoningEfforts: ['off'] }], 'https://gw/api', [], 131072)?.models)
      .toEqual([{ id: 'off-only', name: '只标 off', reasoningEfforts: false }])
  })

  it('rejects a missing gateway root and a catalog with no surviving row', () => {
    expect(projectSnGateway(ROWS, undefined, [], 131072)).toBeUndefined()
    expect(projectSnGateway(ROWS, '', [], 131072)).toBeUndefined()
    expect(projectSnGateway([{ id: 'only-tts', name: 'TTS' }], 'https://gw/api', ['only-tts'], 131072)).toBeUndefined()
  })
})

describe('projectSnGatewayRoute', () => {
  it('defers while signed out, writing nothing', async () => {
    const h = makeSinks({})
    await expect(projectSnGatewayRoute(['SN1'], [], 131072, h.sinks)).resolves.toEqual({ state: 'deferred', detail: '未登录，等待登录后投影' })
    expect(h.calls).toEqual(['access'])
  })

  it('stores the credential before the profile and reports the model count', async () => {
    const h = makeSinks({ token: 'tok-1', result: { ok: true, models: ROWS, invalidSns: [], gatewayUrl: 'https://gw/api' } })
    await expect(projectSnGatewayRoute(['SN1'], DEFAULT_SN_GATEWAY_EXCLUDE, 131072, h.sinks)).resolves.toEqual({
      state: 'ok',
      detail: '声云网关卡已投影（2 个模型）',
    })
    expect(h.calls).toEqual(['access', 'catalog', 'set:tok-1', `put:2:https://gw/api:${SN_GATEWAY_CREDENTIAL}`, 'readDefault', 'listRoutes'])
  })

  it('heals a dangling default after the profile lands, carrying the reasoning effort', async () => {
    const h = makeSinks({
      token: 'tok-1',
      result: { ok: true, models: ROWS, invalidSns: [], gatewayUrl: 'https://gw/api' },
      defaultSelection: { provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'high' },
    })
    await expect(projectSnGatewayRoute(['SN1'], DEFAULT_SN_GATEWAY_EXCLUDE, 131072, h.sinks)).resolves.toEqual({
      state: 'ok',
      detail: '声云网关卡已投影（2 个模型）；默认模型 glm-5.2',
    })
    expect(h.calls).toEqual([
      'access', 'catalog', 'set:tok-1', `put:2:https://gw/api:${SN_GATEWAY_CREDENTIAL}`,
      'readDefault', 'listRoutes', `default:${SN_GATEWAY_PROVIDER}/glm-5.2@high`,
    ])
  })

  it('keeps reporting ok when the default write fails after the card landed', async () => {
    const h = makeSinks({
      token: 'tok-1',
      result: { ok: true, models: ROWS, invalidSns: [], gatewayUrl: 'https://gw/api' },
      defaultSelection: { provider: 'deepseek-official', model: 'deepseek-flash' },
      defaultWriteError: new Error('editor 不可用'),
    })
    await expect(projectSnGatewayRoute(['SN1'], DEFAULT_SN_GATEWAY_EXCLUDE, 131072, h.sinks)).resolves.toEqual({
      state: 'ok',
      detail: '声云网关卡已投影（2 个模型）；默认模型写入未生效（editor 不可用），下次触发重试',
    })
    expect(h.calls[h.calls.length - 1]).toBe(`default:${SN_GATEWAY_PROVIDER}/glm-5.2`)
  })

  it('drops the projection when the session is gone', async () => {
    const h = makeSinks({ token: 'tok-1', result: { ok: false, reason: 'no-session' } })
    await expect(projectSnGatewayRoute(['SN1'], [], 131072, h.sinks)).resolves.toEqual({ state: 'dropped', detail: '登录已退出，移除声云网关卡' })
    expect(h.calls).toEqual(['access', 'catalog', 'drop', 'unset'])
  })

  it('retains the card when every SN reports unregistered (in-session offline lock guards usage)', async () => {
    const h = makeSinks({ token: 'tok-1', result: { ok: false, reason: 'sn-invalid' }, providerRoutes: [SN_GATEWAY_PROVIDER, 'deepseek-official'] })
    await expect(projectSnGatewayRoute(['SNX'], [], 131072, h.sinks)).resolves.toEqual({
      state: 'deferred',
      detail: 'SN 均未登记（离线瞬态或渠道未变更），保留投影',
    })
    expect(h.calls).toEqual(['access', 'catalog'])
  })

  it('defers on expiry and network failures, keeping any existing projection', async () => {
    const expired = makeSinks({ token: 'tok-1', result: { ok: false, reason: 'expired' } })
    await expect(projectSnGatewayRoute(['SN1'], [], 131072, expired.sinks)).resolves.toEqual({ state: 'deferred', detail: '登录令牌已失效，等待续期后重试' })
    expect(expired.calls).toEqual(['access', 'catalog'])
    const unreachable = makeSinks({ token: 'tok-1', result: { ok: false, reason: 'network' } })
    await expect(projectSnGatewayRoute(['SN1'], [], 131072, unreachable.sinks)).resolves.toEqual({ state: 'deferred', detail: '网络不可达，保留现有投影' })
    expect(unreachable.calls).toEqual(['access', 'catalog'])
  })

  it('retains the card when the catalog carries no gateway root or no surviving row', async () => {
    const noUrl = makeSinks({ token: 'tok-1', result: { ok: true, models: ROWS, invalidSns: [] } })
    await expect(projectSnGatewayRoute(['SN1'], [], 131072, noUrl.sinks)).resolves.toEqual({ state: 'deferred', detail: '目录为空或未携带网关地址（离线瞬态），保留投影' })
    expect(noUrl.calls).toEqual(['access', 'catalog'])
    const allExcluded = makeSinks({ token: 'tok-1', result: { ok: true, models: [ROWS[2]!], invalidSns: [], gatewayUrl: 'https://gw/api' } })
    await expect(projectSnGatewayRoute(['SN1'], DEFAULT_SN_GATEWAY_EXCLUDE, 131072, allExcluded.sinks)).resolves.toEqual({ state: 'deferred', detail: '目录为空或未携带网关地址（离线瞬态），保留投影' })
    expect(allExcluded.calls).toEqual(['access', 'catalog'])
  })

  it('fails without a profile write when the credential service is absent', async () => {
    const h = makeSinks({ token: 'tok-1', result: { ok: true, models: ROWS, invalidSns: [], gatewayUrl: 'https://gw/api' }, credentialService: false })
    await expect(projectSnGatewayRoute(['SN1'], [], 131072, h.sinks)).resolves.toEqual({ state: 'failed', detail: '凭据服务不可用，未写入声云网关卡' })
    expect(h.calls).toEqual(['access', 'catalog', 'set:tok-1'])
  })
})

describe('decideDefaultOverride', () => {
  const CHAT_ROWS = [
    { id: 'glm-5.2', name: '智谱大模型', reasoningEfforts: false as const },
    { id: 'deepseek-v4-flash-0731', name: 'DeepSeek-V4', reasoningEfforts: false as const },
  ]
  const registered = new Set([SN_GATEWAY_PROVIDER, 'manual-card'])

  it('heals a dangling non-gateway default to the first row', () => {
    expect(decideDefaultOverride({ provider: 'deepseek-official', model: 'deepseek-flash' }, CHAT_ROWS, registered))
      .toEqual(CHAT_ROWS[0])
  })

  it('keeps an sn-gateway default whose model is still in the catalog', () => {
    expect(decideDefaultOverride({ provider: SN_GATEWAY_PROVIDER, model: 'deepseek-v4-flash-0731' }, CHAT_ROWS, registered))
      .toBeUndefined()
  })

  it('heals an sn-gateway default whose model left the catalog', () => {
    expect(decideDefaultOverride({ provider: SN_GATEWAY_PROVIDER, model: 'glm-5.3-flashx' }, CHAT_ROWS, registered))
      .toEqual(CHAT_ROWS[0])
  })

  it('keeps a default on another registered route', () => {
    expect(decideDefaultOverride({ provider: 'manual-card', model: 'glm-5.3' }, CHAT_ROWS, registered))
      .toBeUndefined()
  })

  it('heals an absent selection but stays undefined without projected rows', () => {
    expect(decideDefaultOverride(undefined, CHAT_ROWS, registered)).toEqual(CHAT_ROWS[0])
    expect(decideDefaultOverride(undefined, [], registered)).toBeUndefined()
  })
})

describe('removeSnGatewayRoute', () => {
  it('removes the profile before the credential', async () => {
    const h = makeSinks({})
    await expect(removeSnGatewayRoute(h.sinks)).resolves.toEqual({ state: 'dropped', detail: '已移除声云网关卡；默认模型待目录恢复' })
    expect(h.calls).toEqual(['drop', 'unset', 'readDefault', 'listRoutes'])
  })
})

describe('gatewayProfileFingerprint', () => {
  it('is stable for equal content and sensitive to catalog or URL changes', async () => {
    const { gatewayProfileFingerprint } = await import('../src/sn-gateway-projection.ts')
    const first = projectSnGateway(ROWS, 'https://harness.sonicrhino.cc/api', DEFAULT_SN_GATEWAY_EXCLUDE, 131_072)!
    const again = projectSnGateway([...ROWS], 'https://harness.sonicrhino.cc/api', DEFAULT_SN_GATEWAY_EXCLUDE, 131_072)!
    expect(gatewayProfileFingerprint(again)).toBe(gatewayProfileFingerprint(first))
    const moved = projectSnGateway(ROWS, 'https://harnessmaster.sonicrhino.cc/api', DEFAULT_SN_GATEWAY_EXCLUDE, 131_072)!
    expect(gatewayProfileFingerprint(moved)).not.toBe(gatewayProfileFingerprint(first))
    const shrunk = projectSnGateway(ROWS.slice(0, 1), 'https://harness.sonicrhino.cc/api', DEFAULT_SN_GATEWAY_EXCLUDE, 131_072)!
    expect(gatewayProfileFingerprint(shrunk)).not.toBe(gatewayProfileFingerprint(first))
  })
})
