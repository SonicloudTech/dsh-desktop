/**
 * Host log file: mirrors the Host child's console output and Desktop lifecycle
 * lines into `host.log` under the platform logs directory, with one-generation
 * size rotation. The sink is strictly advisory — every filesystem failure
 * disables the file and never propagates, because a broken log file must not
 * take the application down with it.
 *
 * Lines carry a local-wall-clock timestamp with its offset marker plus an
 * inferred severity (`[INFO]`/`[WARN]`/`[ERROR]`, from the `[warn]`/`[error]`
 * prefixes the verbose channels already carry); `token=` query values are
 * redacted because the Host's boot URL embeds the loopback Web UI auth token.
 * @module desktop/host-log
 */

import { appendFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Live-file size that triggers rotation; the previous generation is kept. */
const DEFAULT_ROTATE_BYTES = 5 * 1024 * 1024

/** A `token=…` query value, redacted wherever it appears in a line. */
const TOKEN_QUERY = /([?&]token=)[^\s&]+/gu

/** Test seams: deterministic clock, timezone, and a smaller rotation cap. */
export interface HostLogOptions {
  /** Timestamp source; defaults to the real clock. */
  now?: () => Date
  /** Timezone offset source in `Date.getTimezoneOffset` minutes; defaults to each line's clock. */
  offsetMinutes?: () => number
  /** Live-file rotation cap in bytes; defaults to 5 MiB. */
  rotateBytes?: number
}

/** The advisory file log handed to the host process. */
export interface HostLog {
  /** Append one already-complete line of child output (stdout or stderr). */
  write(line: string): void
  /** Append one Desktop lifecycle line (spawn/exit events). */
  lifecycle(line: string): void
  /** Flush a trailing partial line; a no-op once everything is written. */
  close(): void
}

/**
 * Format one instant as local wall-clock time with its offset marker, so a
 * log shared across machines never hides which zone it was written in.
 * @param at - the instant to render.
 * @param offsetMinutes - zone offset in `Date.getTimezoneOffset` minutes (UTC−local).
 * @returns `YYYY-MM-DD HH:mm:ss.SSS ±HH:MM`.
 */
export function formatLocalTimestamp(at: Date, offsetMinutes: number): string {
  // The shifted instant's UTC fields read as the target zone's wall clock;
  // the local-field getters would apply the host zone a second time.
  const shifted = new Date(at.getTime() - offsetMinutes * 60_000)
  const sign = offsetMinutes <= 0 ? '+' : '-'
  const magnitude = Math.abs(offsetMinutes)
  const zone = `${sign}${String(Math.floor(magnitude / 60)).padStart(2, '0')}:${String(magnitude % 60).padStart(2, '0')}`
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} `
    + `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
    + `.${String(shifted.getUTCMilliseconds()).padStart(3, '0')} ${zone}`
}

/**
 * Infer a line's severity from the prefixes the host's verbose channels
 * already carry; anything unmarked reads as info. An advisory guess — a
 * message body quoting `[error]` also reads as an error line.
 */
function logLevel(line: string): 'INFO' | 'WARN' | 'ERROR' {
  if (line.includes('[error]') || line.includes('FATAL')) return 'ERROR'
  if (line.includes('[warn]')) return 'WARN'
  return 'INFO'
}

/**
 * Open the host log appender for one logs directory.
 * @param logsDir - platform logs directory (shared with crash reports).
 * @param options - test seams for clock, timezone, and rotation size.
 * @returns the log; writes after a filesystem failure become no-ops.
 */
export function openHostLog(logsDir: string, options: HostLogOptions = {}): HostLog {
  const rotateBytes = options.rotateBytes ?? DEFAULT_ROTATE_BYTES
  const now = options.now ?? (() => new Date())
  const offsetOf = options.offsetMinutes ?? ((at: Date) => at.getTimezoneOffset())
  const livePath = join(logsDir, 'host.log')
  const previousPath = join(logsDir, 'host.log.1')
  let enabled = true
  let partial = ''

  const append = (line: string): void => {
    if (!enabled || line === '') return
    try {
      rotateIfDue()
      appendFileSync(livePath, line)
    } catch {
      // Disk full, missing directory, locked file: the log is advisory, so
      // stop writing instead of surfacing an error into the application.
      enabled = false
    }
  }

  const rotateIfDue = (): void => {
    let size: number
    try {
      size = statSync(livePath).size
    } catch {
      return // no live file yet
    }
    if (size < rotateBytes) return
    try { rmSync(previousPath, { force: true }) } catch { /* keep appending even if cleanup fails */ }
    try {
      renameSync(livePath, previousPath)
    } catch {
      /* a locked live file keeps growing past the cap until it frees */
    }
  }

  const timestamp = (): string => {
    const at = now()
    return formatLocalTimestamp(at, offsetOf(at))
  }
  // A /g replace always scans the whole string regardless of lastIndex, so
  // one shared regex safely serves every line.
  const redactLine = (line: string): string => line.replace(TOKEN_QUERY, '$1***')

  return {
    write(line: string): void {
      partial += line
      let newlineAt = partial.indexOf('\n')
      while (newlineAt >= 0) {
        const complete = partial.slice(0, newlineAt)
        partial = partial.slice(newlineAt + 1)
        append(`[${timestamp()}] [${logLevel(complete)}] ${redactLine(complete)}\n`)
        newlineAt = partial.indexOf('\n')
      }
    },
    lifecycle(line: string): void {
      append(`[${timestamp()}] [INFO] desktop: ${redactLine(line)}\n`)
    },
    close(): void {
      if (partial !== '') {
        append(`[${timestamp()}] [${logLevel(partial)}] ${redactLine(partial)}\n`)
        partial = ''
      }
    },
  }
}
