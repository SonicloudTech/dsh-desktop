/** Absolute paths of the vendored SDK payload and process PATH setup. */

import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** An archive path segment such as `app.asar` — any name ending in `.asar`. */
const ASAR_SEGMENT = /[\\/][^\\/]+\.asar[\\/]/gu

/**
 * Rewrite an in-asar module path to its physical unpacked twin. electron-builder
 * moves every native library beside an archive (`app.asar`) into its
 * `app.asar.unpacked` sibling; Electron's asar path indirection covers its
 * patched fs API but not koffi's native LoadLibrary, so DLL paths must point at
 * the physical file. Paths outside an archive pass through unchanged.
 * @param path - absolute path possibly inside an app archive.
 * @returns the physical path LoadLibrary can open.
 */
export function unpackedPath(path: string): string {
  ASAR_SEGMENT.lastIndex = 0
  let match: RegExpExecArray | null = null
  let last: RegExpExecArray | null = null
  while ((match = ASAR_SEGMENT.exec(path)) !== null) last = match
  if (last === null) return path
  return path.slice(0, last.index) + last[0].replace('.asar', '.asar.unpacked') + path.slice(last.index + last[0].length)
}

/**
 * Directory holding the vendor binding sources (`deps/bindings`).
 * @returns absolute directory path.
 */
export function bindingsDir(): string {
  return fileURLToPath(new URL('../deps/bindings', import.meta.url))
}

/**
 * Directory holding the platform native payload. Win32 payloads sit directly
 * in `deps/lib`; darwin payloads in `deps/lib/darwin` — the two platforms ship
 * different ffmpeg majors, so they cannot share one flat directory.
 * The result is archive-unpacked: inside a packaged Electron app the module
 * lives in `app.asar` while its libraries sit in `app.asar.unpacked`, and the
 * native loader cannot open archive paths.
 * @returns the platform payload directory.
 */
export function libDir(): string {
  const base = fileURLToPath(new URL('../deps/lib', import.meta.url))
  const platformDir = process.platform === 'darwin' ? 'darwin' : ''
  return unpackedPath(platformDir === '' ? base : join(base, platformDir))
}

/** The per-platform native library file names the vendor bindings load from `libDir()`.
 * ScreenTool ships its payload in a per-platform subtree because the helper tree
 * cannot share the flat mouse-SDK directory. */
export const LIB_NAMES = {
  win32: { umouse: 'uMouseSdk.dll', asr: 'AsrTools.dll', typer: 'typer.dll', screentool: 'screentool/win32/screentool.dll' },
  // darwin libDir is the flat deps/lib/darwin (ffmpeg majors differ), while the
  // ScreenTool subtree hangs off the platform-independent deps/lib root, same
  // as win32 — hence the parent hop.
  darwin: { umouse: 'libuMouseSdk.dylib', typer: 'libtyper.dylib', screentool: '../screentool/darwin/libscreentool.dylib' },
} as const

/**
 * Absolute helper executable path to pass to `sct_set_helper_path`: the Qt
 * helper ships inside the ScreenTool payload subtree beside the client library.
 * @returns `helper/screenhelper.exe` on win32; the `.app` bundle binary on darwin.
 */
export function screentoolHelperPath(): string {
  const base = process.platform === 'darwin' ? join(libDir(), '..') : libDir()
  const dir = join(base, 'screentool', process.platform === 'darwin' ? 'darwin' : 'win32')
  return process.platform === 'darwin'
    ? join(dir, 'helper', 'screenhelper.app', 'Contents', 'MacOS', 'screenhelper')
    : join(dir, 'helper', 'screenhelper.exe')
}

/**
 * Prepends `dir` to `process.env.PATH` so DLL indirect dependencies (FFmpeg, VC
 * runtime) resolve from the payload directory instead of stale System32 copies.
 * Idempotent: a PATH already starting with `dir` is left untouched.
 * @param dir - payload directory to prepend.
 * @param env - environment override for tests; defaults to `process.env`.
 */
export function prependPath(dir: string, env: { PATH?: string } = process.env): void {
  const current = env.PATH ?? ''
  const first = current.split(delimiter)[0]
  if (first === dir) return
  env.PATH = dir + delimiter + current
}
