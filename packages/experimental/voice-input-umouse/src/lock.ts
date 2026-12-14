/**
 * Cross-process device lock: only one Host process may own the mouse at a time.
 * uMouseSdk opens devices shared, so two initialized processes would both receive
 * key events and double-type. The lock file carries `{pid, heartbeat}`; a live
 * owner refreshes the heartbeat, and a heartbeat older than the stale window
 * lets a later process take over after a crashed owner.
 */

import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs'

/** Test seams for the lock; every hook defaults to the real process behavior. */
export interface DeviceLockInternals {
  /** Replaces `process.pid` for the lock payload. */
  pid?: number
  /** Replaces `Date.now()`. */
  now?: () => number
  /** Replaces atomic create (`openSync` with `wx`); returns false when the file exists. */
  tryCreate?: (path: string, content: string) => boolean
  /** Replaces reading the current lock payload; undefined when absent or unreadable. */
  readFile?: (path: string) => string | undefined
  /** Replaces overwriting the lock payload (heartbeat refresh). */
  writeFile?: (path: string, content: string) => void
  /** Replaces lock-file removal. */
  unlink?: (path: string) => void
  /** Replaces reading the lock file's mtime in epoch milliseconds; undefined when absent or unreadable. */
  statMtime?: (path: string) => number | undefined
  /** Replaces liveness probing of a lock owner pid; undefined disables the dead-pid takeover. */
  isAlive?: (pid: number) => boolean
  /** Replaces the heartbeat timer factory (defaults to `setInterval`, unref'd). */
  setInterval?: (handler: () => void, ms: number) => TimerLike
  /** Replaces the heartbeat timer stop. */
  clearInterval?: (timer: TimerLike) => void
  /** Heartbeat refresh period; default 5000 ms. */
  heartbeatMs?: number
  /** Heartbeat age considered abandoned; default 30000 ms. */
  staleMs?: number
}

/** Minimal timer surface used by the lock. */
export interface TimerLike {
  unref?: () => void
}

/** Handle for a successfully acquired device lock. */
export interface DeviceLockHandle {
  /** Rewrite the heartbeat timestamp immediately. */
  refresh(): void
  /** Remove the lock file and stop the heartbeat timer. */
  release(): void
}

interface LockPayload {
  pid: number
  heartbeat: number
}

/** `DeviceLockInternals` with every seam resolved to its default. */
interface Resolved {
  pid: number
  now(): number
  tryCreate(path: string, content: string): boolean
  readFile(path: string): string | undefined
  writeFile(path: string, content: string): void
  unlink(path: string): void
  statMtime(path: string): number | undefined
  isAlive(pid: number): boolean | undefined
  setInterval(handler: () => void, ms: number): TimerLike
  clearInterval(timer: TimerLike): void
  heartbeatMs: number
  staleMs: number
}

function resolveInternals(internals: DeviceLockInternals): Resolved {
  return {
    pid: internals.pid ?? process.pid,
    now: internals.now ?? (() => Date.now()),
    tryCreate: internals.tryCreate ?? ((path, content) => {
      let fd: number
      try {
        fd = openSync(path, 'wx')
      } catch {
        return false
      }
      try {
        writeSync(fd, content)
      } finally {
        closeSync(fd)
      }
      return true
    }),
    readFile: internals.readFile ?? ((path) => {
      try {
        return readFileSync(path, 'utf8')
      } catch {
        return undefined
      }
    }),
    writeFile: internals.writeFile ?? ((path, content) => {
      const fd = openSync(path, 'w')
      try {
        writeSync(fd, content)
      } finally {
        closeSync(fd)
      }
    }),
    unlink: internals.unlink ?? ((p) => { unlinkSync(p) }),
    statMtime: internals.statMtime ?? ((path) => {
      try {
        return statSync(path).mtimeMs
      } catch {
        return undefined
      }
    }),
    // process.kill(pid, 0) probes existence without signaling on POSIX; on
    // Windows Node maps it to the same liveness check.
    isAlive: internals.isAlive ?? ((pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM'
      }
    }),
    setInterval: internals.setInterval ?? ((handler, ms) => setInterval(handler, ms)),
    clearInterval: internals.clearInterval ?? ((timer) =>{  clearInterval(timer as unknown as ReturnType<typeof setInterval>) }),
    heartbeatMs: internals.heartbeatMs ?? 5000,
    staleMs: internals.staleMs ?? 30000,
  }
}

function parsePayload(raw: string | undefined): LockPayload | undefined {
  if (raw === undefined) return undefined
  try {
    const o = JSON.parse(raw) as Partial<LockPayload>
    if (typeof o.pid !== 'number' || typeof o.heartbeat !== 'number') return undefined
    return { pid: o.pid, heartbeat: o.heartbeat }
  } catch {
    return undefined
  }
}

/**
 * Try to own the device lock at `lockPath`.
 * @param lockPath - lock file location (under the product home).
 * @param internals - test seams for time, filesystem, and timers.
 * @returns the lock handle, or null when a live owner holds the lock.
 */
export function acquireDeviceLock(lockPath: string, internals: DeviceLockInternals = {}): DeviceLockHandle | null {
  const r = resolveInternals(internals)
  const payload = (): string => JSON.stringify({ pid: r.pid, heartbeat: r.now() })

  const claim = (): boolean => {
    if (r.tryCreate(lockPath, payload())) return true
    const held = parsePayload(r.readFile(lockPath))
    if (held === undefined) {
      // An unparseable lock is either a concurrent takeover racing this read
      // (its file stays inside the stale window) or a crashed writer's corpse
      // — a file NTFS delivered with committed size but unflushed, zeroed
      // data. A live owner rewrites the file every heartbeat, so an mtime
      // older than the stale window proves nothing can refresh the corpse;
      // remove and retry once. Within the window the race interpretation
      // keeps the lock held.
      const mtime = r.statMtime(lockPath)
      if (mtime === undefined || r.now() - mtime < r.staleMs) return false
      r.unlink(lockPath)
      return r.tryCreate(lockPath, payload())
    }
    if (r.now() - held.heartbeat < r.staleMs) {
      // A fresh heartbeat whose owner pid no longer exists is a corpse that
      // cannot refresh again (kill -9 between heartbeats): take the lock
      // instead of waiting out the stale window.
      return r.isAlive === undefined || r.isAlive(held.pid) ? false : r.unlink(lockPath) === undefined && r.tryCreate(lockPath, payload())
    }
    // Abandoned lock from a crashed owner: remove and retry once.
    r.unlink(lockPath)
    return r.tryCreate(lockPath, payload())
  }
  if (!claim()) return null

  let released = false
  const handle: DeviceLockHandle = {
    refresh(): void {
      if (released) return
      r.writeFile(lockPath, payload())
    },
    release(): void {
      if (released) return
      released = true
      r.clearInterval(timer)
      r.unlink(lockPath)
    },
  }
  const timer = r.setInterval(() =>{  handle.refresh() }, r.heartbeatMs)
  timer.unref?.()
  return handle
}
