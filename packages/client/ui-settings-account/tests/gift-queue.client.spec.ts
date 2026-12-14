/** Gift-queue behavior: per-SN checks once, card ordering, dismiss pop, claim outcomes, departure grace. */
import { describe, expect, it, vi } from 'vitest'
import { GiftEndpoints, GiftQueue, GIFT_SN_DEPART_GRACE_MS, resolvedSns } from '../src/client/gift-queue.ts'
import type { PhoneLoginGiftClaimResult, PhoneLoginGiftStatusResult } from '@deepseek-ai/dsh-api-phone-login-controller/types'

/** One scripted status map: SN → verdict; missing SNs answer claimed=false 5 points. */
/** Counting endpoints: same contract as the real seam, with call records. */
function endpoints(
  statuses: Record<string, PhoneLoginGiftStatusResult>,
  claimResult: (sn: string) => PhoneLoginGiftClaimResult,
): GiftEndpoints & { statusCalls: string[]; claimCalls: string[] } {
  const statusCalls: string[] = []
  const claimCalls: string[] = []
  return {
    statusCalls,
    claimCalls,
    giftStatus: async (sn) => { statusCalls.push(sn); return statuses[sn] ?? { ok: true, claimed: false, points: 5, sn } },
    giftClaim: async (sn) => { claimCalls.push(sn); return claimResult(sn) },
  }
}

/** Drain microtasks so queued status calls settle. */
const settle = async (): Promise<void> => { await new Promise(resolve => setTimeout(resolve, 0)) }

describe('resolvedSns', () => {
  it('keeps resolved unique SNs in row order and drops nulls', () => {
    expect(resolvedSns([{ sn: null }, { sn: 'A' }, { sn: 'A' }, { sn: '' }, { sn: 'B' }])).toEqual(['A', 'B'])
  })
})

describe('GiftQueue', () => {
  it('surfaces an unclaimed SN once and never rechecks it', async () => {
    const seam = endpoints({}, () => ({ ok: true, points: 5, pointsBalance: 10, sn: 'A' }))
    const queue = new GiftQueue(seam)
    queue.update(['A'])
    await settle()
    expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
    queue.update(['A'])
    expect(seam.statusCalls).toEqual(['A'])
  })

  it('never surfaces claimed or disabled SNs', async () => {
    const queue = new GiftQueue(endpoints({
      CLAIMED: { ok: true, claimed: true, points: 5, sn: 'CLAIMED' },
      OFF: { ok: false, reason: 'disabled' },
    }, () => { throw new Error('unused') }))
    queue.update(['CLAIMED', 'OFF'])
    await settle()
    expect(queue.getSnapshot().card).toBeUndefined()
  })

  it('dismisses the front card and pops the next pending SN', async () => {
    const queue = new GiftQueue(endpoints({}, () => { throw new Error('unused') }))
    queue.update(['OLD', 'NEW'])
    await settle()
    expect(queue.getSnapshot().card).toEqual({ sn: 'NEW', points: 5 })
    queue.dismiss()
    expect(queue.getSnapshot().card).toEqual({ sn: 'OLD', points: 5 })
    queue.dismiss()
    expect(queue.getSnapshot().card).toBeUndefined()
    queue.update(['OLD', 'NEW'])
    expect(queue.getSnapshot().card).toBeUndefined()
  })

  it('keeps the card, the verdict, and a dismissal through a brief departure (flap)', async () => {
    vi.useFakeTimers()
    try {
      const settleF = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
      const seam = endpoints({}, () => { throw new Error('unused') })
      const queue = new GiftQueue(seam)
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
      queue.update([])
      // The showing card rides out the flap instead of blinking off.
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
      expect(seam.statusCalls).toEqual(['A'])

      queue.dismiss()
      queue.update([])
      expect(queue.getSnapshot().card).toBeUndefined()
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toBeUndefined()
      expect(seam.statusCalls).toEqual(['A'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-checks an SN on replug after its departure outlasts the grace', async () => {
    vi.useFakeTimers()
    try {
      const settleF = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
      const seam = endpoints({}, () => { throw new Error('unused') })
      const queue = new GiftQueue(seam)
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
      queue.update([])
      await vi.advanceTimersByTimeAsync(GIFT_SN_DEPART_GRACE_MS + 1)
      expect(queue.getSnapshot().card).toBeUndefined()
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
      expect(seam.statusCalls).toEqual(['A', 'A'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-detects after reset without a device push, and clears verdicts on the way', async () => {
    const seam = endpoints({}, () => { throw new Error('unused') })
    const queue = new GiftQueue(seam)
    queue.update(['A'])
    await settle()
    expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
    // 登录边沿：设备集合未变，reset 自身重跑检测（无需新的设备推送）
    queue.reset()
    await settle()
    expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
    expect(seam.statusCalls).toEqual(['A', 'A'])
  })

  it('re-prompts a dismissed SN only after its departure outlasts the grace', async () => {
    vi.useFakeTimers()
    try {
      const settleF = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
      const seam = endpoints({}, () => { throw new Error('unused') })
      const queue = new GiftQueue(seam)
      queue.update(['A'])
      await settleF()
      queue.dismiss()
      expect(queue.getSnapshot().card).toBeUndefined()
      // 拔掉且超过宽限：关闭标记随到期清除
      queue.update([])
      await vi.advanceTimersByTimeAsync(GIFT_SN_DEPART_GRACE_MS + 1)
      // 插回：重新检测并再次提示
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('reset cancels an armed grace and clears the state at once', async () => {
    vi.useFakeTimers()
    try {
      const settleF = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
      const seam = endpoints({}, () => { throw new Error('unused') })
      const queue = new GiftQueue(seam)
      queue.update(['A'])
      await settleF()
      queue.update([])
      queue.reset()
      // 登录边沿是硬边界：宽限定时器已取消，推进时间不再清除任何东西，
      // 下一次设备推送在新世代里重新检测。
      await vi.advanceTimersByTimeAsync(GIFT_SN_DEPART_GRACE_MS + 1)
      queue.update(['A'])
      await settleF()
      expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
      expect(seam.statusCalls).toEqual(['A', 'A'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reset clears verdicts and dismissal so a re-login re-detects a dismissed SN', async () => {
    const seam = endpoints({}, () => { throw new Error('unused') })
    const queue = new GiftQueue(seam)
    queue.update(['A'])
    await settle()
    queue.dismiss()
    expect(queue.getSnapshot().card).toBeUndefined()
    queue.update(['A'])
    expect(queue.getSnapshot().card).toBeUndefined()
    queue.reset()
    queue.update(['A'])
    await settle()
    expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
  })

  it('discards in-flight status answers from before a reset', async () => {
    let release: ((value: PhoneLoginGiftStatusResult) => void) | undefined
    const seam: GiftEndpoints & { statusCalls: string[] } = {
      statusCalls: [],
      giftStatus: sn => new Promise((resolve) => { seam.statusCalls.push(sn); release = resolve }),
      giftClaim: () => { throw new Error('unused') },
    }
    const queue = new GiftQueue(seam)
    queue.update(['A'])
    // SN 离线后再 reset：lastSns 已空，reset 不会重开检测；
    // 旧世代响应迟到被世代守卫丢弃，卡片不出现。
    queue.update([])
    queue.reset()
    release?.({ ok: true, claimed: false, points: 5, sn: 'A' })
    await settle()
    expect(queue.getSnapshot().card).toBeUndefined()
  })

  it('keeps the queue alive through a no-session answer', async () => {
    const seam = endpoints({ OFFLINE: { ok: false, reason: 'no-session' } }, () => { throw new Error('unused') })
    const queue = new GiftQueue(seam)
    queue.update(['OFFLINE'])
    await settle()
    expect(queue.getSnapshot().card).toBeUndefined()
    // 同一连接内再触发：仍会重试（结论未写入）
    delete (seam as { statuses?: unknown }).statuses
    queue.update(['OFFLINE'])
    await settle()
  })

  it('claims the front card, removes it, and pops the next', async () => {
    const seam = endpoints({}, sn => ({ ok: true, points: 7, pointsBalance: 12, sn }))
    const queue = new GiftQueue(seam)
    queue.update(['A', 'B'])
    await settle()
    expect(queue.getSnapshot().card).toEqual({ sn: 'B', points: 5 })
    await expect(queue.claim()).resolves.toBe(7)
    expect(queue.getSnapshot().card).toEqual({ sn: 'A', points: 5 })
    expect(seam.claimCalls).toEqual(['B'])
  })

  it('treats already-claimed and disabled claims as terminal, keeps network failures claimable', async () => {
    const queue = new GiftQueue(endpoints({}, () => ({ ok: false, reason: 'claimed' })))
    queue.update(['A'])
    await settle()
    await expect(queue.claim()).resolves.toBeUndefined()
    expect(queue.getSnapshot().card).toBeUndefined()

    const flaky = new GiftQueue(endpoints({}, () => ({ ok: false, reason: 'network' })))
    flaky.update(['B'])
    await settle()
    await expect(flaky.claim()).resolves.toBeUndefined()
    expect(flaky.getSnapshot().card).toEqual({ sn: 'B', points: 5 })
  })

  it('deactivates everything on sign-out', async () => {
    const queue = new GiftQueue(endpoints({}, () => { throw new Error('unused') }))
    queue.update(['A'])
    await settle()
    queue.deactivate()
    expect(queue.getSnapshot().card).toBeUndefined()
    queue.update(['A'])
    expect(queue.getSnapshot().card).toBeUndefined()
  })
})
