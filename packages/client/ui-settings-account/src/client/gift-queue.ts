/** Per-SN newcomer-gift detection queue: watch online SNs, check per connection, surface claimable cards one at a time. */
import type { VoiceMouseSource } from '@deepseek-ai/dsh-experimental-api-voice-mouse/client'
import type { PhoneLoginGiftClaimResult, PhoneLoginGiftStatusResult } from '@deepseek-ai/dsh-api-phone-login-controller/types'

/** One claimable gift card: the SN and the points its gift grants. */
export interface GiftCard {
  readonly sn: string
  readonly points: number
}

/** The queue's public snapshot: the current card, or none. */
export interface GiftQueueSnapshot {
  /** The card to show now; the front of the unclaimed, undismissed queue. */
  readonly card: GiftCard | undefined
}

/** The seam the queue reads: gift endpoints over the live session. */
export interface GiftEndpoints {
  /** Read one SN's gift status. */
  giftStatus(sn: string): Promise<PhoneLoginGiftStatusResult>
  /** Claim one SN's gift into the account. */
  giftClaim(sn: string): Promise<PhoneLoginGiftClaimResult>
}

/** Upper bound of online SNs checked per trigger; beyond it rows are ignored. */
export const GIFT_SN_CHECK_LIMIT = 4

/**
 * How long an SN may stay off the device table before its queue state clears.
 * Sized from measured flap links: ~2 s cycles (2026-11-20 Windows) and ~10 s
 * cycles (2026-11-30 Mac) dominate, with sparse 40–60 s reconnect backoffs;
 * 60 s covers them all while a genuine unplug-and-walk-away (minutes) still
 * re-prompts on replug.
 */
export const GIFT_SN_DEPART_GRACE_MS = 60_000

/**
 * The per-login-session gift queue. SNs enter from the device table
 * (resolved serials only); each connection checks once — claimed or disabled
 * verdicts hold while the SN stays connected, and an SN whose departure
 * outlasts {@link GIFT_SN_DEPART_GRACE_MS} clears its verdict so replugging
 * re-checks; a brief departure (a flapping link) keeps the verdict, the
 * dismissal, and a showing card untouched. Unclaimed SNs surface as cards,
 * newest connection first, one at a time; dismissing pops the next, claiming
 * removes and reports the landed points — claiming needs only the backend,
 * so a card stays claimable through a brief departure. Sign-out/in resets
 * everything (in-flight answers from the previous generation are discarded,
 * grace timers cancelled) while the queue stays alive for the next login.
 */
export class GiftQueue {
  private readonly endpoints: GiftEndpoints
  private readonly listeners = new Set<() => void>()
  /** SNs checked during this login session with their outcome. */
  private readonly checked = new Map<string, { claimed: boolean }>()
  /** SNs the user dismissed; quiet until their departure outlasts the grace. */
  private readonly dismissed = new Set<string>()
  /** Unclaimed, undismissed SNs with their points, newest connection first. */
  private pending: { sn: string; points: number }[] = []
  /** SNs whose status call is in flight. */
  private readonly inFlight = new Set<string>()
  /** Departed SNs waiting out the grace before their queue state clears. */
  private readonly departed = new Map<string, ReturnType<typeof setTimeout>>()
  /** Online set behind the last update; late answers validate against it. */
  private onlineSet: ReadonlySet<string> = new Set()
  /** Last online SN list, oldest first; reset re-detects against it. */
  private lastSns: string[] = []
  /** Bumped by reset; requests carry the generation they were opened under. */
  private generation = 0
  private card: GiftCard | undefined
  private active = true

  /**
   * @param endpoints - the gift status/claim seam.
   */
  constructor(endpoints: GiftEndpoints) {
    this.endpoints = endpoints
  }

  /** Observe the front card; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private snapshotCache: GiftQueueSnapshot = { card: undefined }
  private snapshotDirty = true

  /** Read the identity-stable current snapshot. */
  getSnapshot(): GiftQueueSnapshot {
    if (this.snapshotDirty) {
      this.snapshotCache = { card: this.card }
      this.snapshotDirty = false
    }
    return this.snapshotCache
  }

  /**
   * Clear every per-login verdict so the next login re-detects from scratch.
   * In-flight answers from before the reset are discarded by generation.
   */
  reset(): void {
    this.generation += 1
    for (const timer of this.departed.values()) clearTimeout(timer)
    this.departed.clear()
    this.checked.clear()
    this.dismissed.clear()
    this.pending = []
    this.inFlight.clear()
    this.setCard(undefined)
    // A login edge changes no device, so no device push will follow: re-run
    // detection against the last online set to repopulate the queue.
    if (this.active && this.lastSns.length > 0) this.update(this.lastSns)
  }

  /** Freeze permanently: plugin teardown only. */
  deactivate(): void {
    this.active = false
    this.reset()
  }

  /**
   * Feed one device-table snapshot: check newly resolved SNs (bounded), keep
   * briefly departed SNs' state through the grace, and mirror the newest
   * pending SN as the card.
   * @param sns - every online device's resolved serial, oldest connection first.
   */
  update(sns: readonly string[]): void {
    if (!this.active) return
    const online = sns.slice(-GIFT_SN_CHECK_LIMIT)
    this.lastSns = online
    this.onlineSet = new Set(online)
    // A departure arms the grace timer rather than clearing state on the
    // spot: a flapping link must not hide the card, drop the user's
    // dismissal, or re-query the gift status per flap. Only a departure that
    // outlasts the grace reads as a real unplug — that replug re-checks and
    // re-prompts even if the card was closed before.
    for (const sn of [...this.checked.keys(), ...this.dismissed]) {
      if (!this.onlineSet.has(sn)) this.armDeparture(sn)
    }
    // A return inside the grace cancels it: the flap changed nothing.
    for (const sn of [...this.departed.keys()]) {
      if (this.onlineSet.has(sn)) {
        clearTimeout(this.departed.get(sn))
        this.departed.delete(sn)
      }
    }
    for (const sn of online) {
      if (this.checked.has(sn) || this.inFlight.has(sn) || this.dismissed.has(sn)) continue
      this.inFlight.add(sn)
      const generation = this.generation
      void this.endpoints.giftStatus(sn).then((result) => {
        this.inFlight.delete(sn)
        if (!this.active || generation !== this.generation) return
        if (!this.onlineSet.has(sn)) return
        // no-session/expired skip: the SN stays unchecked and a later trigger
        // (login edge, replug) retries; claimed/disabled are terminal.
        if (!result.ok) return
        this.checked.set(sn, { claimed: result.claimed })
        if (!result.claimed && result.points > 0) {
          this.pending = [...this.pending.filter(row => row.sn !== sn), { sn, points: result.points }]
        }
        this.refreshCard()
      }).catch(() => { this.inFlight.delete(sn) })
    }
    this.refreshCard()
  }

  /**
   * Start the grace countdown for one departed SN; a duplicate arm is a no-op
   * (the live timer keeps its original deadline).
   * @param sn - the SN that just left the device table.
   */
  private armDeparture(sn: string): void {
    if (this.departed.has(sn)) return
    const generation = this.generation
    this.departed.set(sn, setTimeout(() => {
      this.departed.delete(sn)
      if (!this.active || generation !== this.generation) return
      this.checked.delete(sn)
      this.dismissed.delete(sn)
      this.pending = this.pending.filter(row => row.sn !== sn)
      this.refreshCard()
    }, GIFT_SN_DEPART_GRACE_MS))
  }

  /** Pop the current card (user closed it); the next pending SN surfaces. */
  dismiss(): void {
    const card = this.card
    if (card === undefined) return
    this.dismissed.add(card.sn)
    this.pending = this.pending.filter(row => row.sn !== card.sn)
    this.refreshCard()
  }

  /**
   * Claim the current card's gift.
   * @returns the landed points when the claim succeeded, undefined otherwise.
   */
  async claim(): Promise<number | undefined> {
    const card = this.card
    if (card === undefined) return undefined
    const generation = this.generation
    const result = await this.endpoints.giftClaim(card.sn)
    if (!this.active || generation !== this.generation) return undefined
    if (result.ok) {
      this.checked.set(card.sn, { claimed: true })
      this.pending = this.pending.filter(row => row.sn !== card.sn)
      this.refreshCard()
      return result.points
    }
    if (result.reason === 'claimed' || result.reason === 'disabled' || result.reason === 'expired' || result.reason === 'no-session') {
      this.checked.set(card.sn, { claimed: true })
      this.pending = this.pending.filter(row => row.sn !== card.sn)
      this.refreshCard()
    }
    return undefined
  }

  /** The card mirrors the newest pending SN; a briefly departed SN stays
   * pending through the grace, so a flapping link never blinks the card. */
  private refreshCard(): void {
    const front = this.pending[this.pending.length - 1]
    this.setCard(front === undefined ? undefined : { sn: front.sn, points: front.points })
  }

  private setCard(card: GiftCard | undefined): void {
    if (this.card === card) return
    this.card = card
    this.snapshotDirty = true
    for (const listener of [...this.listeners]) listener()
  }
}

/**
 * Collect resolved SNs from one device-table snapshot, oldest first (the
 * model's row order), for {@link GiftQueue.update}.
 * @param devices - the voice-mouse device rows.
 */
export function resolvedSns(devices: readonly { sn: string | null }[]): string[] {
  const sns: string[] = []
  for (const device of devices) {
    if (device.sn !== null && device.sn !== '' && !sns.includes(device.sn)) sns.push(device.sn)
  }
  return sns
}

/**
 * Bind one queue to a device source for a scope's lifetime. Snapshots whose
 * resolved-SN set is unchanged (battery and DPI updates) never reach the
 * queue; only membership changes — plugs, unplugs, swaps — trigger work.
 */
export function bindGiftQueue(queue: GiftQueue, devices: VoiceMouseSource): () => void {
  let lastKey = ''
  const push = (): void => {
    const sns = resolvedSns(devices.getSnapshot().devices)
    const key = sns.join(',')
    if (key === lastKey) return
    lastKey = key
    queue.update(sns)
  }
  const stop = devices.subscribe(push)
  push()
  return stop
}
