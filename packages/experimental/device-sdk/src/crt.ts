/**
 * Bundled VC-runtime preload. The four vendor DLLs are built with the VS2022 14.4x
 * toolchain and import the MSVCP140/VCRUNTIME140 family. The default DLL search
 * order visits System32 before PATH, so a machine carrying an older test CRT there
 * crashes `AsrTools` at startup even though `deps/lib` ships the matching build.
 * Loading our copies by absolute path first binds later imports to the in-memory
 * version (verified fix from the vendor demo's preload-crt.js).
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createLazyRequire } from '@deepseek-ai/dsh-lazy-require'

/** Minimal koffi surface used here; the real module exports far more. */
interface KoffiLike {
  load(path: string): unknown
}

/** Load koffi on first preload; the caller's package resolves the dependency. */
const requireKoffi = createLazyRequire<KoffiLike>('koffi', import.meta.url)

/** Load order: vcruntime first, then msvcp140 (the latter imports the former). */
const CRT_ORDER = [
  'vcruntime140.dll', 'vcruntime140_1.dll',
  'msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll',
  'msvcp140_atomic_wait.dll', 'msvcp140_codecvt_ids.dll',
] as const

/** Test seams for this module; every hook defaults to the real process behavior. */
export interface CrtPreloadInternals {
  /** Replaces `process.platform`. */
  platform?: NodeJS.Platform
  /** Replaces `fs.existsSync` for payload probing. */
  exists?: (path: string) => boolean
  /** Replaces `koffi.load`. */
  load?: (path: string) => unknown
  /** Replaces the fallback `console.warn` on preload failure. */
  warn?: (message: string) => void
}

const preloadedDirs = new Set<string>()

/**
 * Preload the bundled VC runtime from `dir` before any vendor DLL is loaded.
 * Idempotent per directory; a failed preload falls back to the system runtime
 * (preload is only needed when the system copy is older than the bundled one).
 * @param dir - payload directory holding the CRT DLLs (`libDir()`).
 * @param internals - test seams for platform and filesystem/load operations.
 * @returns the absolute paths actually preloaded this call (empty when skipped).
 */
export function preloadBundledCrt(dir: string, internals: CrtPreloadInternals = {}): string[] {
  const platform = internals.platform ?? process.platform
  const exists = internals.exists ?? existsSync
  const load = internals.load ?? ((path: string) => requireKoffi().load(path))
  const warn = internals.warn ?? ((message: string) =>{  console.warn(message) })
  if (platform !== 'win32' || preloadedDirs.has(dir)) return []
  const loaded: string[] = []
  try {
    for (const name of CRT_ORDER) {
      const path = join(dir, name)
      if (!exists(path)) continue
      load(path) // hold no explicit reference: koffi keeps loaded modules alive
      loaded.push(path)
    }
  } catch (error) {
    warn(`bundled CRT preload failed (falling back to system runtime): ${String(error)}`)
    return []
  }
  preloadedDirs.add(dir)
  return loaded
}
