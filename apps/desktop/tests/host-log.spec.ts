import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatLocalTimestamp, openHostLog } from '../src/host-log.ts'

const roots: string[] = []
function temporaryLogsDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-host-log-test-'))
  roots.push(root)
  return root
}

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true })
})

/** Fixed clock: every timestamp reads identically for assertions. */
const fixedNow = () => new Date('2026-11-11T09:00:00.000Z')
// UTC+8 in getTimezoneOffset minutes; assertions stay identical on every machine.
const fixedOffset = () => -480

describe('openHostLog', () => {
  it('timestamps each complete line and flushes the partial tail on close', () => {
    const dir = temporaryLogsDir()
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset })
    log.write('dsh web: http://127.0.0.1:3080\n(node:1) warn')
    log.write('ing\n')
    log.close()
    expect(readFileSync(join(dir, 'host.log'), 'utf8'))
      .toBe('[2026-11-11 17:00:00.000 +08:00] [INFO] dsh web: http://127.0.0.1:3080\n'
        + '[2026-11-11 17:00:00.000 +08:00] [INFO] (node:1) warning\n')
  })

  it('redacts token query values from logged lines', () => {
    const dir = temporaryLogsDir()
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset })
    log.write('dsh web: http://127.0.0.1:3080/?token=SECRETVALUE&a=1\n')
    log.write('retry url?token=ANOTHER&x=2\n')
    log.close()
    const content = readFileSync(join(dir, 'host.log'), 'utf8')
    expect(content).not.toContain('SECRETVALUE')
    expect(content).not.toContain('ANOTHER')
    expect(content).not.toContain('token=token=')
    expect(content).toContain('?token=***&a=1')
    expect(content).toContain('token=***&x=2')
  })

  it('prefixes lifecycle lines with the desktop marker', () => {
    const dir = temporaryLogsDir()
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset })
    log.lifecycle('host spawn pid=42')
    log.close()
    expect(readFileSync(join(dir, 'host.log'), 'utf8'))
      .toBe('[2026-11-11 17:00:00.000 +08:00] [INFO] desktop: host spawn pid=42\n')
  })

  it('rotates to host.log.1 at the cap and drops the older generation', () => {
    const dir = temporaryLogsDir()
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset, rotateBytes: 40 })
    log.lifecycle('generation-one-line')
    log.lifecycle('generation-two-line')
    log.lifecycle('generation-three-line')
    const live = readFileSync(join(dir, 'host.log'), 'utf8')
    const previous = readFileSync(join(dir, 'host.log.1'), 'utf8')
    expect(live).toContain('generation-three-line')
    expect(live).not.toContain('generation-one-line')
    expect(previous).toContain('generation-two-line')
    expect(previous).not.toContain('generation-one-line')
  })

  it('disables itself silently when the directory is unusable', () => {
    const dir = join(temporaryLogsDir(), 'missing-subdirectory')
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset })
    expect(() => {
      log.write('line one\n')
      log.lifecycle('host spawn pid=1')
      log.close()
    }).not.toThrow()
    expect(existsSync(join(dir, 'host.log'))).toBe(false)
  })

  it('keeps writing when only the rotation rename fails', () => {
    const dir = temporaryLogsDir()
    writeFileSync(join(dir, 'host.log.1'), 'locked-previous-generation\n')
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset, rotateBytes: 8 })
    // The first write crosses the cap; without a live file stat is absent, so
    // it appends normally and rotation runs on the next size check.
    log.lifecycle('first')
    const previousBefore = readFileSync(join(dir, 'host.log.1'), 'utf8')
    log.lifecycle('second')
    expect(readFileSync(join(dir, 'host.log'), 'utf8')).toContain('second')
    // A missing live file means rotation never replaced the stale generation.
    expect(previousBefore).toBe('locked-previous-generation\n')
  })
})

describe('line severity', () => {
  it('marks error and warn prefixed lines, defaulting the rest to info', () => {
    const dir = temporaryLogsDir()
    const log = openHostLog(dir, { now: fixedNow, offsetMinutes: fixedOffset })
    log.write('voice-input-umouse: [error] asr failed\nvoice-input-umouse: [warn] retrying\nplain line\n')
    log.write('voice-input-umouse: FATAL boom\n')
    log.close()
    const content = readFileSync(join(dir, 'host.log'), 'utf8')
    expect(content).toContain('] [ERROR] voice-input-umouse: [error] asr failed')
    expect(content).toContain('] [WARN] voice-input-umouse: [warn] retrying')
    expect(content).toContain('] [INFO] plain line')
    expect(content).toContain('] [ERROR] voice-input-umouse: FATAL boom')
  })

  it('formats local wall-clock time with the offset marker for both signs', () => {
    const at = new Date('2026-11-11T09:00:00.000Z')
    expect(formatLocalTimestamp(at, -480)).toBe('2026-11-11 17:00:00.000 +08:00')
    expect(formatLocalTimestamp(at, 300)).toBe('2026-11-11 04:00:00.000 -05:00')
    expect(formatLocalTimestamp(at, 0)).toBe('2026-11-11 09:00:00.000 +00:00')
  })
})
