/** Billing wire layer: SN decoding, the six endpoint calls, and their parsers against fake envelopes. */
import { describe, expect, it, vi } from 'vitest'
import { ShengyunClient } from '@deepseek-ai/dsh-phone-login/http'
import {
  decodeSnFromToken, fetchConsumeSummary, fetchOrderStatus, fetchPackages, fetchPayConfigs,
  fetchPointPackages, postCreateOrder,
} from '../src/http.ts'

/** One scripted client answering every authorized call with one JSON envelope. */
function client(body: unknown, status = 200): ShengyunClient {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  return new ShengyunClient({ baseURL: 'https://harness.test', companyId: '1015', now: () => 0, fetch: fetch as unknown as typeof globalThis.fetch })
}

/** A `mouse_` token whose base64url payload carries the SN. */
function token(sn: string): string {
  return `mouse_${Buffer.from(JSON.stringify({ id: 'u1', sn, merchant_id: 1, exp: 2_000_000_000 })).toString('base64url')}.sig`
}

const envelope = (data: unknown, time = 1): unknown => ({ code: 1, msg: '成功', data, time })

describe('decodeSnFromToken', () => {
  it('decodes the SN from the payload and rejects absent or blank values', () => {
    expect(decodeSnFromToken(token('SN1'))).toBe('SN1')
    expect(decodeSnFromToken(token(''))).toBeUndefined()
    expect(decodeSnFromToken('mouse_not-base64!.sig')).toBeUndefined()
  })
})

describe('fetchPayConfigs', () => {
  it('shapes the configs and carries the fallback flag', async () => {
    const result = await fetchPayConfigs(client(envelope({
      company_id: 1, fallback: false, sn: 'SN1',
      configs: [{ payChannel: 'wechat', remark: '微信', status: 1 }, { payChannel: 'paypal', remark: 'PP', status: 0 }],
    })), 'T')
    expect(result).toEqual({
      ok: true,
      value: { fallback: false, configs: [{ payChannel: 'wechat', remark: '微信', status: 1 }, { payChannel: 'paypal', remark: 'PP', status: 0 }] },
    })
  })

  it('rejects a response whose configs are missing', async () => {
    await expect(fetchPayConfigs(client(envelope({})), 'T')).resolves.toMatchObject({
      ok: false, failure: { kind: 'rejected', message: expect.stringContaining('payConfigs') },
    })
  })
})

describe('fetchPackages', () => {
  const ROWS = { list: [
    { id: 4, title: '轻量体验', price: 4500, originalPrice: 5000, points: 500, status: 1, weigh: 30 },
    { id: 9, title: '下架', price: 1, originalPrice: 2, points: 3, status: 0, weigh: 1 },
  ] }

  it('shapes sale rows and drops anything off sale', async () => {
    await expect(fetchPackages(client(envelope(ROWS)), 'T')).resolves.toEqual({
      ok: true, value: [{ id: 4, title: '轻量体验', price: 4500, originalPrice: 5000, points: 500, status: 1 }],
    })
  })

  it('rejects a row missing the rendered fields', async () => {
    await expect(fetchPackages(client(envelope({ list: [{ id: 1, title: 'x' }] })), 'T')).resolves.toMatchObject({
      ok: false, failure: { kind: 'rejected', message: expect.stringContaining('package row') },
    })
  })
})

describe('fetchPointPackages', () => {
  it('shapes rows, mapping blank expiry to permanent and unset money to zero', async () => {
    await expect(fetchPointPackages(client(envelope({
      total: 1,
      list: [{ id: 3, title: '存量余额迁移', points: 422, remaining: 422, consumed: 0, expireTime: null, expired: false, source: 'migrate' }],
    })), 'T', 1, 5)).resolves.toEqual({
      ok: true,
      value: { total: 1, list: [{ id: 3, title: '存量余额迁移', points: 422, remaining: 422, consumed: 0, expireTime: null, expired: false, source: 'migrate', createTime: '', orderId: 0, price: 0, originalPrice: 0 }] },
    })
  })
})

describe('fetchConsumeSummary', () => {
  it('maps the window totals, legend models, and daily stacked rows', async () => {
    await expect(fetchConsumeSummary(client(envelope({
      models: [{ modelId: 106, model: 'glm-5.3-flashx', points: 2, tokens: 72_464, count: 2, percent: 100 }],
      byModel: [
        { date: '2026-11-04', points: 2, byModel: [{ modelId: 106, model: 'glm-5.3-flashx', points: 2 }, { modelId: 7, model: 'glm-5.2', points: 0 }] },
        { date: '2026-11-05', points: 4, byModel: [{ modelId: 106, model: 'glm-5.3-flashx', points: 0 }, { modelId: 7, model: 'glm-5.2', points: 4 }] },
      ],
      points: { consumed: 6, count: 3, tokens: 600_000 },
      tokens: { chatCount: 3, grandTotal: 100_000, input: 72_306, other: 0, output: 158, total: 100_000 },
      start: '2026-11-04T00:00:00+08:00', end: '2026-11-05T23:59:59+08:00', period: 'custom',
    })), 'T', '2026-11-04', '2026-11-05')).resolves.toEqual({
      ok: true,
      value: {
        models: [{ modelId: 106, model: 'glm-5.3-flashx', points: 2, tokens: 72_464, count: 2, percent: 100 }],
        byModel: [
          { date: '2026-11-04', points: 2, byModel: [{ modelId: 106, model: 'glm-5.3-flashx', points: 2 }, { modelId: 7, model: 'glm-5.2', points: 0 }] },
          { date: '2026-11-05', points: 4, byModel: [{ modelId: 106, model: 'glm-5.3-flashx', points: 0 }, { modelId: 7, model: 'glm-5.2', points: 4 }] },
        ],
        consumed: 6, input: 72_306, output: 158, total: 100_000,
        start: '2026-11-04T00:00:00+08:00', end: '2026-11-05T23:59:59+08:00',
      },
    })
  })

  it('treats an empty window as zeros and rejects a summary without points/tokens', async () => {
    await expect(fetchConsumeSummary(client(envelope({
      models: [], byModel: [], points: { consumed: 0, count: 0, tokens: 0 },
      tokens: { chatCount: 0, grandTotal: 0, input: 0, other: 0, output: 0, total: 0 },
      start: '2026-11-03T00:00:00+08:00', end: '2026-11-03T23:59:59+08:00',
    })), 'T', '2026-11-03', '2026-11-03')).resolves.toMatchObject({ ok: true, value: { consumed: 0, byModel: [] } })
    await expect(fetchConsumeSummary(client(envelope({ byModel: [] })), 'T', '2026-11-03', '2026-11-03')).resolves.toMatchObject({
      ok: false, failure: { kind: 'rejected', message: expect.stringContaining('consumeSummary') },
    })
  })
})

describe('postCreateOrder and order reads', () => {
  const ORDER = { orderNo: 'H1', packageId: 4, packageTitle: '轻量体验', payChannel: 'wechat', codeUrl: 'weixin://wxpay/bizpayurl?pr=x', amount: 4500, originalPrice: 5000, points: 500, status: 0, paidTime: null, createTime: '2026-11-04T10:06:24.907+08:00' }

  it('shapes a created order, stamping it from the envelope and the request', async () => {
    // The create row ships no createTime or packageId; both come from the
    // envelope stamp and the request arguments.
    const row = { orderNo: 'H1', packageTitle: '轻量体验', payChannel: 'wechat', codeUrl: 'weixin://wxpay/bizpayurl?pr=x', amount: 4500, originalPrice: 5000, points: 500, status: 0 }
    await expect(postCreateOrder(client(envelope(row, 1_793_773_669)), 'T', 4, 'wechat')).resolves.toEqual({
      ok: true,
      value: { ...ORDER, createTime: '2026-11-04T06:27:49.000Z' },
    })
  })

  it('rejects a created order without its number or payment payload', async () => {
    await expect(postCreateOrder(client(envelope({ packageTitle: 'x' })), 'T', 4, 'wechat')).resolves.toMatchObject({
      ok: false, failure: { kind: 'rejected', message: expect.stringContaining('orderNo/codeUrl') },
    })
  })

  it('takes the alipay scan link from qrCode when codeUrl is absent', async () => {
    const row = { orderNo: 'H2', packageTitle: '轻量体验', payChannel: 'alipay', qrCode: 'https://qr.alipay.com/bax04415zgo21fdrvzhb30f4', outTradeNo: 'ALI-1', amount: 4500, originalPrice: 5000, points: 500, status: 0 }
    await expect(postCreateOrder(client(envelope(row, 1_793_773_669)), 'T', 4, 'alipay')).resolves.toMatchObject({
      ok: true, value: { orderNo: 'H2', codeUrl: 'https://qr.alipay.com/bax04415zgo21fdrvzhb30f4', payChannel: 'alipay' },
    })
  })

  it('shapes an order-status read as the payment-state row it is', async () => {
    // The status row carries payment state only; identity fields the client
    // draft already owns arrive synthesized.
    const row = { orderNo: 'H1', payChannel: 'wechat', amount: 4500, points: 500, status: 2, paidTime: '2026-11-04T10:09:00+08:00' }
    await expect(fetchOrderStatus(client(envelope(row, 1_793_773_708)), 'T', 'H1')).resolves.toEqual({
      ok: true,
      value: { orderNo: 'H1', packageId: 0, packageTitle: '', payChannel: 'wechat', codeUrl: '', amount: 4500, originalPrice: 0, points: 500, status: 2, paidTime: '2026-11-04T10:09:00+08:00', createTime: '2026-11-04T06:28:28.000Z' },
    })
  })


})
