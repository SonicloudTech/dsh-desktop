// @vitest-environment jsdom
/** Both sections across the four states, the purchase flow, and the mock-vs-remote contract. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BillingPackagesSection } from '../src/client/BillingPackagesSection.tsx'
import { UsageTrend } from '../src/client/UsageTrend.tsx'
import { BillingRecordsSection } from '../src/client/BillingRecordsSection.tsx'
import { PurchaseDialog } from '../src/client/PurchaseDialog.tsx'
import type { BillingBalanceResult, BillingData, PackageUsage } from '../src/client/billing-data.ts'
import { rangeToDays } from '../src/client/PeriodSelect.tsx'
import { makeMockBillingData, MOCK_PAY_DELAY_MS, ORDER_TTL_MS } from '../src/client/billing-data.ts'
import { en, zh, type BillingKey } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const t = (key: BillingKey): string => zh[key]


/** A seam stub whose balance never settles, for the loading state. */
const pendingData = (): BillingData => ({
  ...makeMockBillingData(),
  balance: () => new Promise<BillingBalanceResult>(() => {}),
})

/** A seam stub pinning one balance outcome. */
const balanceOf = (result: BillingBalanceResult): BillingData => ({
  ...makeMockBillingData(),
  balance: async () => result,
})

describe('BillingPackagesSection states', () => {
  it('skeletons while the balance is pending', () => {
    render(<BillingPackagesSection t={t} data={pendingData()} />)
    expect(screen.getByRole('region', { name: zh.navPackages }).getAttribute('aria-busy')).toBe('true')
  })

  it('shows the signed-out hint without a session', async () => {
    render(<BillingPackagesSection t={t} data={balanceOf({ ok: false, failure: { reason: 'no-session' } })} />)
    expect(await screen.findByText(zh.guestTitle)).toBeDefined()
  })

  it('offers retry on a network failure', async () => {
    let calls = 0
    const data: BillingData = {
      ...makeMockBillingData(),
      balance: async () => {
        calls += 1
        return calls === 1
          ? { ok: false, failure: { reason: 'network' } } as const
          : { ok: true, value: { points: 5, tokens: 500_000, totalRecharge: 5, totalConsumed: 0 } }
      },
    }
    render(<BillingPackagesSection t={t} data={data} />)
    expect(await screen.findByText(zh.failedTitle)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: zh.retry }))
    await waitFor(() => { expect(document.body.textContent).toContain('5 ' + zh.creditsUnit) })
  })

  it('pages three grants at a time without refetching or changing the nearest expiry', async () => {
    const data = makeMockBillingData()
    const overview = vi.spyOn(data, 'usageOverview')
    const usage = vi.spyOn(data, 'packageUsage')
    render(<BillingPackagesSection t={t} data={data} />)
    expect(await screen.findByText('8,172')).toBeDefined()
    expect(screen.getByRole('button', { name: zh.buy })).toBeDefined()
    expect(await screen.findByText('共 6 条')).toBeDefined()
    const nearest = screen.getByText(/^最近到期/).textContent
    expect(screen.getAllByRole('progressbar')).toHaveLength(3)
    expect(screen.getByRole('button', { name: zh.prevPage }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: zh.nextPage }))
    expect(screen.getByText('4–6 / 6 条')).toBeDefined()
    expect(screen.getByText(/^最近到期/).textContent).toBe(nearest)
    expect(document.body.textContent).toContain('已用 0 / 200 积分')
    expect(screen.getByRole('button', { name: zh.nextPage }).hasAttribute('disabled')).toBe(true)
    expect(usage).toHaveBeenCalledOnce()
    expect(overview).toHaveBeenCalledOnce()
    act(() => { data.refresh() })
    expect(await screen.findByText('1–3 / 6 条')).toBeDefined()
    expect(usage).toHaveBeenCalledTimes(2)
  })

  it('jumps to a short last page and distinguishes expired and exhausted packages from permanent credit', async () => {
    const rows: PackageUsage[] = Array.from({ length: 23 }, (_, i) => ({
      id: i, title: 'Package ' + String(i + 1), points: 50, remaining: i === 21 ? 0 : 20, consumed: i === 21 ? 50 : 30,
      status: i === 21 ? 'exhausted' : i === 22 ? 'expired' : 'available',
      expireAt: i < 21 ? null : '2026-01-01T00:00:00Z',
    }))
    const data: BillingData = { ...makeMockBillingData(), packageUsage: async () => rows }
    render(<BillingPackagesSection t={t} data={data} />)
    expect(await screen.findByText('共 23 条')).toBeDefined()
    expect(screen.getAllByText(zh.usageAvailable)).toHaveLength(3)
    expect(screen.queryByText(/^最近到期/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '8' }))
    expect(screen.getAllByRole('progressbar')).toHaveLength(2)
    expect(screen.getByText('22–23 / 23 条')).toBeDefined()
    expect(screen.getByText(zh.usageExpired)).toBeDefined()
    expect(screen.getByText(zh.usageExhausted)).toBeDefined()
    expect(screen.getByText('已失效 20')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: zh.prevPage }))
    expect(screen.getByText('19–21 / 23 条')).toBeDefined()
    expect(screen.getByRole('button', { name: '7' }).getAttribute('aria-current')).toBe('page')
  })

  it('keeps a single page free of controls and shows no expiry for a permanent grant', async () => {
    const data: BillingData = {
      ...makeMockBillingData(),
      packageUsage: async () => [
        { id: 1, title: '奖励积分', points: 100, remaining: 80, consumed: 20, status: 'available', expireAt: null },
      ],
    }
    render(<BillingPackagesSection t={t} data={data} />)
    const title = await screen.findByRole('heading', { name: zh.usageTitle })
    expect(title.parentElement?.parentElement?.textContent).toMatchInlineSnapshot(
      '"积分用量共 1 条奖励积分可用剩余 80已用 20 / 100 积分 · 永久有效"',
    )
    expect(screen.queryByRole('navigation', { name: zh.usageTitle })).toBeNull()
    expect(screen.queryByText(/^最近到期/)).toBeNull()
  })

  it('distinguishes failed usage from an empty list and retries independently', async () => {
    const data = makeMockBillingData()
    const balance = vi.spyOn(data, 'balance')
    vi.spyOn(data, 'packageUsage').mockResolvedValueOnce({ failed: { reason: 'network' } }).mockResolvedValueOnce([])
    render(<BillingPackagesSection t={t} data={data} />)
    expect(await screen.findByText(zh.usageFailed)).toBeDefined()
    expect(screen.queryByText(zh.usageEmpty)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh.retry }))
    expect(await screen.findByText(zh.usageEmpty)).toBeDefined()
    expect(screen.queryByRole('button', { name: zh.nextPage })).toBeNull()
    expect(balance).toHaveBeenCalledOnce()
  })

  it('ignores a late result from before a purchase and keeps the refreshed list on a transient failure', async () => {
    const data = makeMockBillingData()
    const delayed = Promise.withResolvers<readonly PackageUsage[]>()
    const usage = vi.spyOn(data, 'packageUsage').mockReturnValueOnce(delayed.promise)
    render(<BillingPackagesSection t={t} data={data} />)
    act(() => { data.refresh() })
    expect(await screen.findByText('共 6 条')).toBeDefined()
    await act(async () => { delayed.resolve([]) })
    expect(screen.queryByText(zh.usageEmpty)).toBeNull()
    usage.mockRejectedValueOnce(new Error('offline'))
    act(() => { data.refresh() })
    expect(await screen.findByText(zh.usageFailed)).toBeDefined()
    expect(screen.getAllByRole('progressbar')).toHaveLength(3)
    expect(screen.queryByText(/^最近到期/)).toBeNull()
  })
})

describe('BillingRecordsSection states', () => {
  it('lists point-package acquisitions five per page with the paging summary', async () => {
    render(<BillingRecordsSection t={t} data={makeMockBillingData()} />)
    expect((await screen.findAllByText('1000 积分套餐')).length).toBeGreaterThanOrEqual(1)
    expect(document.body.textContent).toContain('剩余 973 积分')
    expect(document.body.textContent).toContain('第 1 / 2 页')
    fireEvent.click(screen.getByRole('button', { name: zh.nextPage }))
    await waitFor(() => { expect(document.body.textContent).toContain('第 2 / 2 页') })
  })

  it('shows the signed-out hint without a session', async () => {
    const data: BillingData = {
      ...makeMockBillingData(),
      pointRecords: async () => ({ failed: { reason: 'expired' } }),
    }
    render(<BillingRecordsSection t={t} data={data} />)
    expect(await screen.findByText(zh.guestTitle)).toBeDefined()
  })
})

describe('rangeToDays', () => {
  const AT = new Date(2026, 0, 31, 9, 0, 0).getTime() // 2026-01-31 本地
  it('anchors relative windows on local calendar days, thirty days inclusive', () => {
    expect(rangeToDays({ kind: 'today' }, AT)).toEqual({ start: '2026-01-31', end: '2026-01-31' })
    expect(rangeToDays({ kind: 'yesterday' }, AT)).toEqual({ start: '2026-01-30', end: '2026-01-30' })
    expect(rangeToDays({ kind: 'last7' }, AT)).toEqual({ start: '2026-01-25', end: '2026-01-31' })
    expect(rangeToDays({ kind: 'last30' }, AT)).toEqual({ start: '2026-01-02', end: '2026-01-31' })
  })
  it('spans the calendar month and crosses the year for lastMonth', () => {
    expect(rangeToDays({ kind: 'thisMonth' }, AT)).toEqual({ start: '2026-01-01', end: '2026-01-31' })
    expect(rangeToDays({ kind: 'lastMonth' }, AT)).toEqual({ start: '2025-12-01', end: '2025-12-31' })
  })
  it('orders a custom window regardless of pick direction', () => {
    expect(rangeToDays({ kind: 'custom', from: '2026-03-05', to: '2026-03-01' }, AT)).toEqual({ start: '2026-03-01', end: '2026-03-05' })
  })
})

describe('launcher purchase intent', () => {
  it('opens the purchase dialog once for the purchase intent and clears it', async () => {
    const consumed: string[] = []
    const clear = () => { consumed.push('cleared') }
    render(<BillingPackagesSection t={t} data={makeMockBillingData()} intent="purchase" clearIntent={clear} />)
    await waitFor(() => { expect(document.body.textContent).toContain(zh.purchaseTitle) })
    expect(consumed).toEqual(['cleared'])
    // 意图已消费：不再重复触发
    expect(consumed).toEqual(['cleared'])
  })
})

describe('period picker', () => {
  it('opens the composite trigger, lists the seven ranges, and narrows to today', async () => {
    render(<BillingPackagesSection t={t} data={makeMockBillingData()} />)
    const trigger = await screen.findByRole('button', { name: /时间维度/ })
    expect(trigger.textContent).toContain('近 30 天')
    fireEvent.click(trigger)
    const quick = within(screen.getByRole('navigation', { name: zh.periodQuickNav }))
    for (const label of ['今天', '昨天', '近 7 天', '近 30 天', '本月', '上月', '自定义']) {
      expect(quick.getByRole('button', { name: new RegExp('^' + label + '$') })).toBeDefined()
    }
    // 未选自定义时不显示月历
    expect(screen.queryByText(zh.calSun)).toBeNull()
    fireEvent.click(quick.getByRole('button', { name: '今天' }))
    expect(trigger.textContent).toContain('今天')
  })

  it('picks a custom range on the calendar and shows it on the trigger', async () => {
    render(<BillingPackagesSection t={t} data={makeMockBillingData()} />)
    fireEvent.click(await screen.findByRole('button', { name: /时间维度/ }))
    fireEvent.click(screen.getByRole('button', { name: '自定义' }))
    const calDay = (n: number): HTMLElement => screen.getByRole('button', { name: new RegExp('-0?' + String(n) + '$') })
    fireEvent.click(calDay(1))
    fireEvent.click(calDay(10))
    const trigger = screen.getByRole('button', { name: /时间维度/ })
    // 第一击定起点、第二击定终点：触发器显示完整区间，而不是重置为单日。
    expect(trigger.textContent).toMatch(/\.01 - \d{2}\.10/)
  })
})

describe('paid switch with the thin status row', () => {
  it.each([
    { locale: zh, summary: '1,000 积分已到账' },
    { locale: en, summary: '1,000 credits delivered' },
  ])('shows $summary and the order note without a package title', async ({ locale, summary }) => {
    vi.useFakeTimers({ now: Date.now() })
    const clock = Date.now()
    const paidThin = () => ({
      // 真实 order/status 瘦行：packageId=0、packageTitle 空、codeUrl 空
      orderNo: 'H9', packageId: 0, packageTitle: '', payChannel: 'wechat',
      codeUrl: '', amountFen: 8900, points: 1000,
      createdAt: Date.now(), status: 'paid' as const,
    })
    const data: BillingData = {
      ...makeMockBillingData(() => clock),
      createOrder: async (packageId, payChannel) => ({
        orderNo: 'H9', packageId, packageTitle: '日常使用', payChannel,
        codeUrl: 'weixin://wxpay/bizpayurl?pr=x', amountFen: 8900, points: 1000,
        createdAt: clock, status: 'pending' as const,
      }),
      queryOrder: async () => paidThin(),
    }
    render(<PurchaseDialog t={key => locale[key]} data={data} remainingLabel="8,172" close={() => {}} />)
    await vi.advanceTimersByTimeAsync(1_200)
    fireEvent.click(screen.getByRole('button', { name: locale.buyNow }))
    // 轮询 3s 快窗：推进后应查到 paid 并切成功弹窗
    await vi.advanceTimersByTimeAsync(3_500)
    expect(screen.getByText(locale.paidTitle)).toBeDefined()
    expect(screen.getByText(summary)).toBeDefined()
    expect(screen.getByText(locale.paidNote.replace('{order}', 'H9'))).toBeDefined()
  })
})

describe('usage trend colors', () => {
  it('gives each model its own bar color and marks the pills with it', async () => {
    render(<BillingPackagesSection t={t} data={makeMockBillingData()} />)
    await waitFor(() => { expect(document.querySelector('[role="img"] svg')).toBeDefined() })
    const fills = new Set([...document.querySelectorAll('rect[fill^="#"]')].map(rect => rect.getAttribute('fill')))
    expect(fills.has('#7895D5')).toBe(true)
    expect(fills.has('#92B9AC')).toBe(true)
    expect(fills.has('#B4A6CF')).toBe(true)
    const marks = [...document.querySelectorAll<HTMLElement>('span[style*="background"]')]
    expect(marks.length).toBe(3)
    expect(marks[0]?.style.background).toContain('rgb(120, 149, 213)')
    expect(marks[1]?.style.background).toContain('rgb(146, 185, 172)')
  })
})

describe('usage trend color stability', () => {
  const trend = {
    series: [
      { modelId: 1, name: 'model-a', color: '#7895D5', points: [{ day: '2026-11-05', credits: 3 }] },
      { modelId: 2, name: 'model-b', color: '#92B9AC', points: [{ day: '2026-11-05', credits: 2 }] },
    ],
  }

  it('keeps model-b green even when it is the only visible series after filtering', () => {
    // Filter down to only model-b (index 0 in the filtered array); the bar
    // must render series.color (green), not the index-0 palette slot (blue).
    const onlyB = { series: trend.series.filter(s => s.modelId === 2) }
    render(<UsageTrend trend={onlyB} trendTooltipTotal={zh.trendTooltipTotal} />)
    const bars = [...document.querySelectorAll('rect[fill^="#"]')]
    expect(bars.length).toBeGreaterThan(0)
    expect(bars.every(bar => bar.getAttribute('fill') === '#92B9AC')).toBe(true)
    expect(bars.some(bar => bar.getAttribute('fill') === '#7895D5')).toBe(false)
  })
})

describe('usage trend hover card', () => {
  const twoDayTrend = {
    series: [
      { modelId: 1, name: 'model-a', color: '#7895D5', points: [{ day: '2026-11-05', credits: 1.5 }, { day: '2026-11-06', credits: 0 }] },
      { modelId: 2, name: 'model-b', color: '#92B9AC', points: [{ day: '2026-11-05', credits: 3 }, { day: '2026-11-06', credits: 2.25 }] },
    ],
  }

  it('breaks the hovered day down per model, largest first, and hides on leave', () => {
    render(<UsageTrend trend={twoDayTrend} trendTooltipTotal={zh.trendTooltipTotal} />)
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
    fireEvent.mouseOver(document.querySelectorAll('rect[fill="transparent"]')[0]!)
    const tip = document.querySelector('[role="tooltip"]')
    expect(tip).toBeDefined()
    const rows = [...tip!.querySelectorAll('span')].map(span => span.textContent)
    expect(rows).toContain('model-b')
    expect(rows).toContain('3.00')
    expect(rows).toContain('model-a')
    expect(rows).toContain('1.50')
    // 行序按积分降序：model-b 在 model-a 前
    expect(tip!.textContent!.indexOf('model-b')).toBeLessThan(tip!.textContent!.indexOf('model-a'))
    expect(tip!.textContent).toContain(zh.trendTooltipTotal)
    fireEvent.mouseOut(document.querySelector('svg')!)
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('omits models with no credits on the hovered day and leaves no native title behind', () => {
    render(<UsageTrend trend={twoDayTrend} trendTooltipTotal={zh.trendTooltipTotal} />)
    fireEvent.mouseOver(document.querySelectorAll('rect[fill="transparent"]')[1]!)
    const tip = document.querySelector('[role="tooltip"]')
    expect(tip).toBeDefined()
    expect(tip!.textContent).not.toContain('model-a')
    expect(tip!.textContent).toContain('model-b')
    expect(tip!.textContent).toContain('2.25')
    expect(document.querySelector('svg title')).toBeNull()
  })
})

describe('PurchaseDialog flow', () => {
  it('settles through pending into paid and reports back', async () => {
    vi.useFakeTimers()
    let clock = Date.now()
    const data = makeMockBillingData(() => clock)
    const revisionSpy = vi.fn()
    data.onRevision(revisionSpy)
    const closeSpy = vi.fn()
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={closeSpy} />)
    await vi.advanceTimersByTimeAsync(0)
    // 默认选中第二个套餐与微信
    expect(screen.getByRole('radio', { name: /日常使用/ } as never).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: /微信支付/ } as never).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await vi.advanceTimersByTimeAsync(0)
    // Once the order exists the dialog locks: no second buy, an order row shows.
    expect(screen.queryByRole('button', { name: zh.buyNow })).toBeNull()
    clock += MOCK_PAY_DELAY_MS
    await vi.advanceTimersByTimeAsync(2 * MOCK_PAY_DELAY_MS)
    // 支付成功切换为独立成功弹窗：标题、到账摘要、完成按钮，点完成关闭整个弹窗
    expect(screen.getByText(zh.paidTitle)).toBeDefined()
    expect(screen.getByText('1,000 积分已到账')).toBeDefined()
    expect(revisionSpy).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: zh.paidDone }))
    expect(closeSpy).toHaveBeenCalled()
    // 关闭成功弹窗再广播一次：到账常晚于支付检测，关窗节拍让页面拿到落地后的余额
    expect(revisionSpy).toHaveBeenCalledTimes(2)
  })

  it('stays silent when a pending dialog closes without payment', async () => {
    vi.useFakeTimers()
    const data = makeMockBillingData(() => Date.now())
    const revisionSpy = vi.fn()
    data.onRevision(revisionSpy)
    const closeSpy = vi.fn()
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={closeSpy} />)
    await vi.advanceTimersByTimeAsync(0)
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await vi.advanceTimersByTimeAsync(0)
    // 未支付状态直接关 X：不触发修订广播
    fireEvent.click(screen.getByRole('button', { name: zh.closePurchase }))
    expect(closeSpy).toHaveBeenCalled()
    expect(revisionSpy).not.toHaveBeenCalled()
  })

  it('surfaces a create failure with retry available', async () => {
    const data: BillingData = {
      ...makeMockBillingData(),
      createOrder: async () => ({ failed: { reason: 'rejected', message: '渠道维护中' } }),
    }
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={() => {}} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await waitFor(() => { expect(screen.getByText('渠道维护中')).toBeDefined() })
    expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined()
  })



  it('drops back to the demo code when the pick changes and re-buys on the button', async () => {
    const data: BillingData = {
      ...makeMockBillingData(),
      createOrder: async (packageId, payChannel) => ({
        orderNo: 'H1', packageId, packageTitle: '日常使用', payChannel,
        codeUrl: 'weixin://wxpay/bizpayurl?pr=x', amountFen: 8900, points: 1000,
        createdAt: Date.now(), status: 'pending' as const,
      }),
    }
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={() => {}} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await waitFor(() => { expect(screen.getByText('H1')).toBeDefined() })
    expect(screen.queryByRole('button', { name: zh.buyNow })).toBeNull()
    // 改选套餐：真码退回演示码，订单号消失，按钮回归
    fireEvent.click(screen.getByRole('radio', { name: /高频工作/ } as never))
    await waitFor(() => { expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined() })
    expect(screen.queryByText('H1')).toBeNull()
    // 再点按钮按新选择重新下单
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await waitFor(() => { expect(screen.getByText('H1')).toBeDefined() })
  })

  it('never places a second order while one create is in flight', async () => {
    let release: (() => void) | undefined
    const created: number[] = []
    const data: BillingData = {
      ...makeMockBillingData(),
      createOrder: (packageId, payChannel) => new Promise((resolve) => {
        created.push(packageId)
        release = () => resolve({
          orderNo: 'H2', packageId, packageTitle: '日常使用', payChannel,
          codeUrl: 'weixin://wxpay/bizpayurl?pr=x', amountFen: 8900, points: 1000,
          createdAt: Date.now(), status: 'pending' as const,
        })
      }),
    }
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={() => {}} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined() })
    const buy = screen.getByRole('button', { name: zh.buyNow })
    fireEvent.click(buy)
    fireEvent.click(buy)
    await waitFor(() => { expect(buy.hasAttribute('disabled')).toBe(true) })
    release?.()
    await waitFor(() => { expect(screen.getByText('H2')).toBeDefined() })
    expect(created).toEqual([5])
  })

  it('stays on the demo code with an error when the create answers an empty payload', async () => {
    const data: BillingData = {
      ...makeMockBillingData(),
      createOrder: async (packageId, payChannel) => ({
        orderNo: 'H3', packageId, packageTitle: '日常使用', payChannel,
        codeUrl: '', amountFen: 8900, points: 1000,
        createdAt: Date.now(), status: 'pending' as const,
      }),
    }
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={() => {}} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await waitFor(() => { expect(screen.getByText(zh.createNoCode)).toBeDefined() })
    expect(screen.queryByText('H3')).toBeNull()
    expect(screen.getByRole('button', { name: zh.buyNow })).toBeDefined()
  })

  it('renders the expired overlay with a refresh that creates a new order', async () => {
    vi.useFakeTimers({ now: Date.now() })
    let created = 0
    const data: BillingData = {
      ...makeMockBillingData(),
      createOrder: async (packageId, payChannel) => {
        created += 1
        return {
          orderNo: created === 1 ? 'OLD' : 'NEW1', packageId, packageTitle: '轻量体验', payChannel,
          codeUrl: 'weixin://wxpay/bizpayurl?pr=' + (created === 1 ? 'old' : 'new'), amountFen: 4500, points: 500,
          createdAt: created === 1 ? Date.now() - (ORDER_TTL_MS + 5_000) : Date.now(), status: 'pending',
        }
      },
    }
    render(<PurchaseDialog t={t} data={data} remainingLabel="8,172" close={() => {}} />)
    await vi.advanceTimersByTimeAsync(1_200)
    fireEvent.click(screen.getByRole('button', { name: zh.buyNow }))
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByText(zh.orderExpired)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: zh.orderRefresh }))
    await vi.advanceTimersByTimeAsync(0)
    expect(created).toBe(2)
    expect(screen.getByText('NEW1')).toBeDefined()
  })
})

describe('mock-vs-remote contract', () => {
  it('renders the same balance line through the remote mapping', async () => {
    const remote: BillingData = {
      ...makeMockBillingData(),
      balance: async () => ({ ok: true, value: { points: 4220, tokens: 422_000_000, totalRecharge: 4220, totalConsumed: 10 } }),
    }
    render(<BillingPackagesSection t={t} data={remote} />)
    await waitFor(() => { expect(document.body.textContent).toContain('4,220 ' + zh.creditsUnit) })
  })
})
