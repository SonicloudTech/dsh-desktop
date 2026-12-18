/**
 * Loading surface of the vendored Shengyun mouse SDK. Every loader runs the
 * mandatory sequence — CRT preload, payload PATH prepend, then the CommonJS
 * binding — and fails loud with the missing payload path when files are gone.
 * @module @deepseek-ai/dsh-experimental-device-sdk
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { preloadBundledCrt } from './crt'
import { libDir, prependPath, LIB_NAMES } from './paths'
import type { AsrToolsModule, ScreenToolModule, TyperModule, UMouseSdkModule } from './types'

/** Test seams for the loaders; every hook defaults to the real process behavior. */
export interface LoadInternals {
  /** Replaces `process.platform`. */
  platform?: NodeJS.Platform
  /** Replaces the binding-module resolution for loader-guard tests. */
  resolveBinding?: (name: string) => unknown
  /** Replaces payload existence probing. */
  exists?: (path: string) => boolean
  /** Replaces the CRT-preload + PATH-prepend process preparation. */
  prepare?: () => void
}

export { preloadBundledCrt } from './crt'
export type { CrtPreloadInternals } from './crt'
export { bindingsDir, libDir, prependPath, screentoolHelperPath, LIB_NAMES } from './paths'
export { ATR_STATE, SCT_ERR, TYPER_MODE, UM_CONN } from './types'
export type {
  AsrTools, AsrToolsModule, ScreenTool, ScreenToolModule, Typer, TyperCaps, TyperModule,
  UmConnectionMode, UmDeviceListing, UMouseSdk, UMouseSdkModule,
} from './types'

const requireFromHere = createRequire(fileURLToPath(import.meta.url))

/**
 * Guard one payload load: unsupported platforms and missing payloads both fail
 * loud, but with distinct messages so hosts can tell "wrong OS" from "broken install".
 * @param libFile - payload file name to verify under `libDir()`.
 * @param platform - platform under test; defaults to `process.platform`.
 * @param exists - payload existence probe; defaults to `fs.existsSync`.
 */
function assertPayloadReady(libFile: string, platform: NodeJS.Platform, exists: (path: string) => boolean): void {
  if (platform !== 'win32' && platform !== 'darwin') {
    throw new Error(`Shengyun mouse SDK payload supports win32 and darwin only (current: ${platform})`)
  }
  const path = join(libDir(), libFile)
  if (!exists(path)) {
    throw new Error(`Shengyun mouse SDK payload missing: ${path}`)
  }
}

/** Binding library-path variables the vendor bindings honor, per library. */
const LIB_ENV_VARS: Record<string, string> = {
  umouse: 'UMSDK_LIB_PATH',
  asr: 'ATR_LIB_PATH',
  typer: 'TYPER_LIB_PATH',
  screentool: 'SCT_LIB_PATH',
}

/**
 * Run the mandatory pre-load sequence once per process: bundled CRT first (a
 * no-op off win32), then the payload PATH prepend that lets indirect
 * dependencies resolve, then the binding library defaults. Inside a packaged
 * Electron app the module lives in `app.asar` while its libraries sit in
 * `app.asar.unpacked`; the bindings' own default resolves the archive path,
 * which the native loader cannot open, so each unset binding variable gains
 * the physical payload file as its default. Explicit variables keep
 * precedence over this resolver default.
 */
function prepareProcess(): void {
  const dir = libDir()
  preloadBundledCrt(dir)
  prependPath(dir)
  const names = LIB_NAMES[process.platform as keyof typeof LIB_NAMES] ?? LIB_NAMES.win32
  for (const key of Object.keys(LIB_ENV_VARS)) {
    // The darwin payload has no AsrTools; the variable stays unset there.
    if (!(key in names)) continue
    const envVar = LIB_ENV_VARS[key]
    if (envVar !== undefined && process.env[envVar] === undefined) {
      process.env[envVar] = join(dir, names[key as keyof typeof names])
    }
  }
}

/**
 * Resolve one binding module after the guard-and-prepare sequence.
 * @param libFile - payload file guarding the load.
 * @param binding - binding specifier passed to the resolver.
 * @param internals - test seams for platform, filesystem, and preparation.
 * @returns the raw binding module value for the caller to cast to its module type.
 */
function loadBinding(libFile: string, binding: string, internals: LoadInternals): unknown {
  const platform = internals.platform ?? process.platform
  assertPayloadReady(libFile, platform, internals.exists ?? existsSync)
  ;(internals.prepare ?? prepareProcess)()
  return (internals.resolveBinding ?? requireFromHere)(binding)
}

/**
 * Resolve the payload file one loader guards for the platform under test.
 * @param library - Library to guard.
 * @param platform - Platform under test.
 * @returns The platform's own file name, or the win32 name when its table has no entry for the library.
 */
function payloadName(library: keyof (typeof LIB_NAMES)['win32'], platform: NodeJS.Platform): string {
  const names: Partial<Record<keyof (typeof LIB_NAMES)['win32'], string>> =
    LIB_NAMES[platform as keyof typeof LIB_NAMES] ?? LIB_NAMES.win32
  return names[library] ?? LIB_NAMES.win32[library]
}

/**
 * Load the uMouseSdk binding (peripheral events, PCM audio, device commands).
 * @param internals - test seams for platform and binding resolution.
 * @returns the binding module with the `UMouseSdk` class and constants.
 */
export function loadUmouse(internals: LoadInternals = {}): UMouseSdkModule {
  return loadBinding(payloadName('umouse', internals.platform ?? process.platform), '../deps/bindings/umouse-sdk.cjs', internals) as UMouseSdkModule
}

/**
 * Load the AsrTools binding (streaming speech recognition sessions).
 * @param internals - test seams for platform and binding resolution.
 * @returns the binding module with the `AsrTools` class and constants.
 */
export function loadAsr(internals: LoadInternals = {}): AsrToolsModule {
  return loadBinding(payloadName('asr', internals.platform ?? process.platform), '../deps/bindings/asr-tools.cjs', internals) as AsrToolsModule
}

/**
 * Load the Typer binding (text/key injection into the focused window).
 * @param internals - test seams for platform and binding resolution.
 * @returns the binding module with the `Typer` class and constants.
 */
export function loadTyper(internals: LoadInternals = {}): TyperModule {
  return loadBinding(payloadName('typer', internals.platform ?? process.platform), '../deps/bindings/typer.cjs', internals) as TyperModule
}

/**
 * Load the ScreenTool binding (helper-spawning capture client).
 * @param internals - test seams for platform and binding resolution.
 * @returns the binding module with the `ScreenTool` class and constants.
 */
export function loadScreentool(internals: LoadInternals = {}): ScreenToolModule {
  const platform = internals.platform ?? process.platform
  if (LIB_NAMES[platform as keyof typeof LIB_NAMES]?.screentool === undefined) {
    // Fail loud when the platform's payload subtree is absent instead of
    // resolving a library path that cannot load.
    throw new Error(`Shengyun ScreenTool payload does not ship for ${platform}`)
  }
  return loadBinding(payloadName('screentool', platform), '../deps/bindings/screentool.cjs', internals) as ScreenToolModule
}
