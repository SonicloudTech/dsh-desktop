/** Billing data seam: fixed values, the mock payment machine, and the Remote-backed mapping. */
import { describe, expect, it, vi } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { PhoneLoginBalanceResult } from '@deepseek-ai/dsh-api-phone-login-controller/types'
import type { BillingResult, ShengyunOrder, ShengyunPackageRow } from '@deepseek-ai/dsh-api-billing-controller/types'
import {
  discountRatio, FIXED_OFFERS, fixedPackageUsage, fixedRecords, formatStamp,
  makeMockBillingData, makeRemoteBillingData, MOCK_PAY_DELAY_MS, sortUsageByExpiry,
} from '../src/client/billing-data.ts'

describe('pure helpers', () => {
  it('ratios offers against their list price', () => {
    expect(discountRatio(FIXED_OFFERS[0]!)).toBeCloseTo(0.9)
    expect(discountRatio(FIXED_OFFERS[1]!)).toBeCloseTo(0.89)
  })

  it('renders a server stamp as a compact local-looking label', () => {
    expect(formatStamp('2026-11-02T15:42:02.71+08:00')).toBe('2026-11-02 15:42')
  })

  it('anchors every fixed date to the supplied clock', () => {
    const now = Date.parse('2026-10-31T00:00:00+08:00')
    expect(fixedPackageUsage(now)[0]!.expireAt).toContain('-11-08 ')
    expect(fixedRecords(now)[0]!.createdAt).toContain('2026-10-31')
  })
})

describe('sortUsageByExpiry', () => {
  it('orders earliest expiry first and sinks permanent rows to the end', () => {
    const rows = [
      { id: 1, expireAt: null },
      { id: 2, expireAt: '2026-11-05T10:00:00+08:00' },
      { id: 3, expireAt: '2026-11-02T10:00:00+08:00' },
      { id: 4, expireAt: null },
    ]
    expect(sortUsageByExpiry(rows).map(row => row.id)).toEqual([3, 2, 1, 4])
  })
})

describe('makeMockBillingData', () => {
  it('serves one fixed ledger page and a miss beyond it', async () => {
    const clock = 0
    const data = makeMockBillingData(() => clock)
    const page = await data.records(1)
    expect(page.ok && page.value.total).toBe(14)
    expect(await data.records(2)).toMatchObject({ ok: false, failure: { reason: 'network' } })
  })

  it('serves the fixed packages and channels', async () => {
    const data = makeMockBillingData()
    const packages = await data.packages()
    expect('failed' in packages ? packages : packages.map(row => row.id)).toEqual([4, 5, 6])
    const channels = await data.payChannels()
    expect('failed' in channels ? channels : channels.map(row => row.payChannel)).toEqual(['wechat', 'alipay'])
  })

  it('settles the purchase flow once the pay delay elapses and broadcasts the revision', async () => {
    let clock = 1_000
    const data = makeMockBillingData(() => clock)
    const revised = vi.fn()
    data.onRevision(revised)
    const draft = await data.createOrder(5, 'wechat')
    if ('failed' in draft) throw new Error('create failed')
    expect(draft.status).toBe('pending')
    const pending = await data.queryOrder(draft.orderNo)
    if ('failed' in pending) throw new Error('query failed')
    expect(pending.status).toBe('pending')
    expect(revised).not.toHaveBeenCalled()
    clock += MOCK_PAY_DELAY_MS
    const paid = await data.queryOrder(draft.orderNo)
    if ('failed' in paid) throw new Error('query failed')
    expect(paid.status).toBe('paid')
    expect(revised).toHaveBeenCalledOnce()
  })

  it('rejects an unknown package or order loudly', async () => {
    const data = makeMockBillingData()
    await expect(data.createOrder(999, 'wechat')).resolves.toMatchObject({ failed: { reason: 'rejected' } })
    await expect(data.queryOrder('nope')).resolves.toMatchObject({ failed: { reason: 'rejected' } })
  })
})

/** One transport envelope around a controller result. */
const frame = <T>(value: T): RemoteResult<BillingResult<T>> => ({ ok: true, value: { ok: true, value } })

/** One live order fixture with its status and creation time. */
const ORDER: ShengyunOrder = {
  orderNo: 'H1', packageId: 4, packageTitle: '轻量体验', payChannel: 'wechat',
  codeUrl: 'weixin://wxpay/bizpayurl?pr=x', amount: 4500, originalPrice: 5000, points: 500,
  status: 0, paidTime: null, createTime: new Date(Date.now() - 1000).toISOString(),
}

/** One sale row fixture. */
const PKG: ShengyunPackageRow = { id: 4, title: '轻量体验', price: 4500, originalPrice: 5000, points: 500, status: 1 }

describe('makeRemoteBillingData', () => {
  it('maps the balance, ledger, packages, channels, and usage over the live faces', async () => {
    const data = makeRemoteBillingData(
      {
        balance: async () => ({ ok: true, value: { ok: true, balance: 42_200_000, points: 422, totalRecharge: 422, totalConsumed: 0 } }),
        records: async () => ({ ok: true, value: { ok: true, total: 556, list: [{
          changeType: 'migrate', changeAmount: 42_133_741, points: 422, balanceAfter: 422,
          modelId: null, packageId: 3, orderId: null, remark: '迁移', createTime: '2026-11-02T15:42:02.71+08:00',
        }] } }),
      },
      {
        payConfigs: async () => frame({ configs: [{ payChannel: 'paypal', remark: 'PP', status: 1 }, { payChannel: 'dead', remark: '', status: 0 }], fallback: false }),
        packages: async () => frame([PKG]),
        consumeSummary: async (start, end) => frame({
          models: [{ modelId: 106, model: 'glm-5.3-flashx', points: 2, tokens: 72_464, count: 2, percent: 100 }],
          byModel: [{ date: '2026-11-04', points: 2, byModel: [{ modelId: 106, model: 'glm-5.3-flashx', points: 2 }] }],
          consumed: 2, input: 72_306, output: 158, total: 72_464,
          start: start + 'T00:00:00+08:00', end: end + 'T23:59:59+08:00',
        }),
        usage: async () => frame({
          summary: { packageCount: 2, totalConsumed: 2, totalRecharge: 422, validPoints: 10_420, validTokens: 1_042_000_000 },
          list: [
            { id: 15, name: '系统赠送 · 新用户体验', title: '系统赠送', source: 'gift', points: 10_000, remaining: 9_000, consumed: 1_000, consumedPercent: 10, exhausted: false, expired: false, permanent: true, expireTime: null, expireTimeText: '', createTime: '2026-11-04T15:09:58+08:00', orderId: 77, priceYuan: 419, originalPriceYuan: 500 },
            { id: 3, name: '存量迁移 · 存量余额迁移', title: '存量余额迁移', source: 'migrate', points: 422, remaining: 422, consumed: 0, consumedPercent: 0, exhausted: false, expired: false, permanent: false, expireTime: '2026-11-02T15:42:02.695+08:00', expireTimeText: '2026-11-02 15:42', createTime: '2026-11-02T15:42:02.695+08:00', orderId: 0, priceYuan: 0, originalPriceYuan: 0 },
          ],
        }),
        pointPackages: async (page, pageSize) => frame({ total: 2, list: [
          { id: 3, title: '存量余额迁移', points: 422, remaining: 422, consumed: 0, expireTime: null, expired: false, source: 'migrate', createTime: '2026-11-02T15:42:02.695+08:00', orderId: 0, price: 0, originalPrice: 0 },
          { id: 15, title: '系统赠送', points: 10_000, remaining: 9_000, consumed: 1_000, expireTime: null, expired: false, source: 'gift', createTime: '2026-11-04T15:09:58+08:00', orderId: 77, price: 419_00, originalPrice: 500_00 },
        ].slice((page - 1) * pageSize, page * pageSize) }),
        createOrder: async () => { throw new Error('unused') },
        orderStatus: async () => { throw new Error('unused') },
      },
    )
    await expect(data.balance()).resolves.toMatchObject({ ok: true, value: { points: 422, tokens: 42_200_000 } })
    await expect(data.records(1)).resolves.toMatchObject({ ok: true, value: { total: 556 } })
    await expect(data.packages()).resolves.toEqual([{ id: 4, title: '轻量体验', points: 500, priceFen: 4500, originalPriceFen: 5000 }])
    await expect(data.payChannels()).resolves.toEqual([{ payChannel: 'paypal', remark: 'PP' }])
    await expect(data.packageUsage()).resolves.toEqual([
      { id: 3, title: '存量迁移 · 存量余额迁移', points: 422, remaining: 422, consumed: 0, expireAt: '2026-11-02T15:42:02.695+08:00' },
      { id: 15, title: '系统赠送 · 新用户体验', points: 10_000, remaining: 9_000, consumed: 1_000, expireAt: null },
    ])
    await expect(data.pointRecords(1)).resolves.toEqual({
      list: [
        { id: 3, title: '存量余额迁移', points: 422, remaining: 422, amountFen: null, orderId: null, expireAt: null, createdAt: '2026-11-02T15:42:02.695+08:00' },
        { id: 15, title: '系统赠送', points: 10_000, remaining: 9_000, amountFen: 41_900, orderId: 77, expireAt: null, createdAt: '2026-11-04T15:09:58+08:00' },
      ],
      page: 1, pageSize: 5, total: 2,
    })
    await expect(data.usageOverview('2026-11-04', '2026-11-04').then(result => result.stats)).resolves.toEqual({
      ok: true, value: { credits: 2, tokensIn: 72_306, tokensOut: 158 },
    })
  })


  it('classifies transport, session, and business failures onto the reasons, logging each', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const data = makeRemoteBillingData(
      {
        balance: async () => ({ ok: false, error: { code: 'unavailable', message: 'down' } }) as unknown as RemoteResult<PhoneLoginBalanceResult>,
        records: async () => { throw new Error('unreachable') },
      },
      {
        payConfigs: async () => ({ ok: true, value: { ok: false, failure: { kind: 'no-session' } } }),
        packages: async () => ({ ok: true, value: { ok: false, failure: { kind: 'rejected', message: 'sn 缺失' } } }),
        pointPackages: async () => frame({ total: 0, list: [] }),
        usage: async () => frame({
          list: [], summary: { packageCount: 0, totalConsumed: 0, totalRecharge: 0, validPoints: 0, validTokens: 0 },
        }),
        consumeSummary: async () => frame({ models: [], byModel: [], consumed: 0, input: 0, output: 0, total: 0, start: '', end: '' }),
        createOrder: async () => { throw new Error('unused') },
        orderStatus: async () => { throw new Error('unused') },
      },
    )
    await expect(data.balance()).resolves.toMatchObject({ ok: false, failure: { reason: 'network' } })
    await expect(data.records(1)).resolves.toMatchObject({ ok: false, failure: { reason: 'network' } })
    // 无设备账号：支付配置失败以 no-device 透出给购买面，渠道行为空；套餐失败对称透出
    await expect(data.payChannels()).resolves.toEqual({ failed: { reason: 'no-session' } })
    await expect(data.packages()).resolves.toEqual({ failed: { reason: 'rejected', message: 'sn 缺失' } })
    const logged = errorSpy.mock.calls.map(call => String(call[0]))
    expect(logged.some(line => line.includes('[billing] user.token/balance 传输失败'))).toBe(true)
    expect(logged.some(line => line.includes('[billing] user.token/records 异常'))).toBe(true)
    expect(logged.some(line => line.includes('[billing] company.sn/payConfigs 失败 kind=no-session'))).toBe(true)
    errorSpy.mockRestore()
  })

  it('maps an order-status read onto the draft and broadcasts on paid', async () => {
    const revised = vi.fn()
    const paid: ShengyunOrder = { ...ORDER, status: 2, paidTime: new Date().toISOString() }
    const data = makeRemoteBillingData(
      { balance: async () => { throw new Error('unused') }, records: async () => { throw new Error('unused') } },
      {
        payConfigs: async () => frame({ configs: [], fallback: false }),
        packages: async () => frame([]),
        pointPackages: async () => frame({ total: 0, list: [] }),
        usage: async () => frame({
          list: [], summary: { packageCount: 0, totalConsumed: 0, totalRecharge: 0, validPoints: 0, validTokens: 0 },
        }),
        consumeSummary: async () => frame({ models: [], byModel: [], consumed: 0, input: 0, output: 0, total: 0, start: '', end: '' }),
        createOrder: async () => frame(ORDER),
        orderStatus: async () => frame(paid),
      },
    )
    data.onRevision(revised)
    await expect(data.createOrder(4, 'wechat')).resolves.toMatchObject({ orderNo: 'H1', status: 'pending' })
    await expect(data.queryOrder('H1')).resolves.toMatchObject({ status: 'paid' })
    expect(revised).toHaveBeenCalledOnce()
  })
})
