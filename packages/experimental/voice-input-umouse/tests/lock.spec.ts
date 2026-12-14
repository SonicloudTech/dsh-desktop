import { describe, expect, it } from 'vitest'
import { acquireDeviceLock, type DeviceLockInternals } from '../src/lock'

/** In-memory filesystem + clock double for lock tests. */
function fakeFs(start = 1000) {
  const files = new Map<string, string>()
  const mtimes = new Map<string, number>()
  let now = start
  const internals: DeviceLockInternals = {
    pid: 4242,
    now: () => now,
    tryCreate: (path, content) => {
      if (files.has(path)) return false
      files.set(path, content)
      mtimes.set(path, now)
      return true
    },
    readFile: path => files.get(path),
    writeFile: (path, content) => {
      files.set(path, content)
      mtimes.set(path, now)
    },
    unlink: (path) => {
      files.delete(path)
      mtimes.delete(path)
    },
    statMtime: path => mtimes.get(path),
    setInterval: () => ({}),
    clearInterval: () => {},
  }
  return {
    files,
    mtimes,
    advance: (ms: number) => {
      now += ms
    },
    internals,
  }
}

const LOCK = '/home/.dsh/umouse.lock'

describe('acquireDeviceLock', () => {
  it('claims a free lock and writes pid plus heartbeat', () => {
    const { files, internals } = fakeFs()
    const lock = acquireDeviceLock(LOCK, internals)
    expect(lock).not.toBeNull()
    expect(JSON.parse(files.get(LOCK) ?? '{}')).toEqual({ pid: 4242, heartbeat: 1000 })
  })

  it('rejects a second claim while the owner heartbeats', () => {
    const { internals } = fakeFs()
    const first = acquireDeviceLock(LOCK, internals)
    expect(first).not.toBeNull()
    internals.pid = 9999
    internals.isAlive = () => true
    expect(acquireDeviceLock(LOCK, internals)).toBeNull()
  })

  it('takes over a fresh lock whose owner pid is dead', () => {
    const { files, internals } = fakeFs()
    const first = acquireDeviceLock(LOCK, internals)
    expect(first).not.toBeNull()
    internals.pid = 9999
    // 心跳未过期但属主进程已死（kill -9 落在两次心跳之间）
    internals.isAlive = () => false
    expect(acquireDeviceLock(LOCK, internals)).not.toBeNull()
    expect(JSON.parse(files.get(LOCK) ?? '{}').pid).toBe(9999)
  })

  it('refresh rewrites the heartbeat', () => {
    const { files, internals, advance } = fakeFs()
    const lock = acquireDeviceLock(LOCK, internals)
    advance(5000)
    lock?.refresh()
    expect(JSON.parse(files.get(LOCK) ?? '{}')).toEqual({ pid: 4242, heartbeat: 6000 })
  })

  it('takes over a stale lock after the owner crashed', () => {
    const { internals, advance } = fakeFs()
    const crashed = acquireDeviceLock(LOCK, internals)
    crashed?.release()
    // Simulate the crash case: file left on disk, heartbeat frozen.
    const { files, internals: dead } = fakeFs(1000)
    void dead
    expect(files.size).toBe(0)
    advance(31000)
    internals.pid = 7777
    const takeover = acquireDeviceLock(LOCK, internals)
    expect(takeover).not.toBeNull()
  })

  it('release removes the file and a follow-up claim succeeds', () => {
    const { files, internals } = fakeFs()
    const lock = acquireDeviceLock(LOCK, internals)
    lock?.release()
    expect(files.has(LOCK)).toBe(false)
    internals.pid = 1234
    expect(acquireDeviceLock(LOCK, internals)).not.toBeNull()
  })

  it('release is idempotent', () => {
    const { internals } = fakeFs()
    const lock = acquireDeviceLock(LOCK, internals)
    lock?.release()
    expect(() => lock?.release()).not.toThrow()
  })

  it('treats a corrupt existing lock as concurrently held', () => {
    const { files, internals } = fakeFs()
    files.set(LOCK, 'not json')
    expect(acquireDeviceLock(LOCK, internals)).toBeNull()
  })

  it('takes over a corrupt lock whose file aged past the stale window', () => {
    // NTFS 交付的零填充尸体：崩溃写残、无 PID 无心跳、mtime 已老
    const { files, mtimes, advance, internals } = fakeFs()
    files.set(LOCK, '\0\0\0')
    mtimes.set(LOCK, 1000)
    advance(31_000)
    internals.pid = 9999
    expect(acquireDeviceLock(LOCK, internals)).not.toBeNull()
    expect(JSON.parse(files.get(LOCK) ?? '{}').pid).toBe(9999)
  })

  it('keeps a corrupt lock held while its file is fresh', () => {
    const { files, internals } = fakeFs()
    files.set(LOCK, '\0\0\0')
    internals.pid = 9999
    expect(acquireDeviceLock(LOCK, internals)).toBeNull()
  })

  it('treats a corrupt lock with unreadable mtime as held', () => {
    const { files, internals } = fakeFs()
    files.set(LOCK, 'not json')
    internals.statMtime = () => undefined
    expect(acquireDeviceLock(LOCK, internals)).toBeNull()
  })

  it('runs the heartbeat timer and stops it on release', () => {
    const { internals } = fakeFs()
    const ticks: string[] = []
    const handles: Array<{ unref?: () => void; stopped?: boolean }> = []
    const withTimer: DeviceLockInternals = {
      ...internals,
      setInterval: (handler) => {
        handles.push({ unref: () => ticks.push('unref') })
        handler()
        return handles[handles.length - 1]!
      },
      clearInterval: (timer) => {
        ;(timer as { stopped?: boolean }).stopped = true
      },
    }
    const lock = acquireDeviceLock(LOCK, withTimer)
    lock?.release()
    expect(ticks).toEqual(['unref'])
    expect(handles[0]).toMatchObject({ stopped: true })
  })
})
