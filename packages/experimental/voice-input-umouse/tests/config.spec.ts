import { describe, expect, it } from 'vitest'
import { Config, DEFAULT_SN_GATEWAY_EXCLUDE } from '../src/index.ts'

const INPUT = { asrService: { appId: 'a', apiKey: 'k', apiSecret: 's', baseURL: 'u' } }

describe('Config', () => {
  it('defaults snModels to off — the product ships without Shengyun catalog loading', () => {
    expect(Config(INPUT).snModels).toBe('off')
  })

  it('reads the route and gateway overrides', () => {
    expect(Config({ ...INPUT, snModels: 'route' }).snModels).toBe('route')
    expect(Config({ ...INPUT, snModels: 'gateway' }).snModels).toBe('gateway')
  })

  it('defaults the gateway exclusion to the chat-rejected dedicated model', () => {
    expect(Config(INPUT).snGatewayExclude).toEqual([...DEFAULT_SN_GATEWAY_EXCLUDE])
  })

  it('reads an explicit gateway exclusion override', () => {
    expect(Config({ ...INPUT, snGatewayExclude: ['other-model'] }).snGatewayExclude).toEqual(['other-model'])
  })
})
