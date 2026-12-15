/** Build and launch the unpackaged Electron shell against the current workspace. */

import { spawn, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import type { DesktopRelease } from '../src/release.ts'
import { developmentRuntimeDirectory, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { prepareDevelopmentProject } from './development-project.ts'
import { prepareDevelopmentApp } from './development-app.ts'
import { preparePrimaryRuntime } from './prepare-primary-runtime.ts'
import { desktopChannel, resolveDesktopChannel } from '../../../scripts/channels.mjs'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY_ROOT = resolve(APP_ROOT, '..', '..')
const BUILD_ROOT = join(APP_ROOT, '.desktop-build')
const DEVELOPMENT_ROOT = join(BUILD_ROOT, 'development')

interface PackageManifest {
  readonly version?: string
}

function packageVersion(path: string, subject: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
  if (typeof manifest.version !== 'string') throw new Error(`desktop development: ${subject} has no version`)
  return manifest.version
}

function debugPort(name: string, fallback: number): number {
  const value = process.env[name]
  if (value === undefined || value === '') return fallback
  const port = Number(value)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`desktop development: ${name} must be an integer from 1 through 65535`)
  }
  return port
}

async function run(command: string, args: readonly string[], cwd: string, environment = process.env): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env: environment, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`desktop development: ${args.join(' ')} exited with ${String(code ?? signal)}`))
    })
  })
}

async function runPackageScript(script: string, cwd: string): Promise<void> {
  const packageManager = process.env.npm_execpath
  if (packageManager === undefined || packageManager === '') {
    throw new Error('desktop development: invoke this launcher through pnpm run dev:desktop or start:desktop')
  }
  await run(process.execPath, [packageManager, 'run', script], cwd)
}

async function launchElectron(): Promise<void> {
  const require = createRequire(import.meta.url)
  const electron: unknown = require('electron')
  if (typeof electron !== 'string') throw new Error('desktop development: electron executable is unavailable')
  const mainPort = debugPort('DSH_DESKTOP_MAIN_INSPECT_PORT', 9229)
  const rendererPort = debugPort('DSH_DESKTOP_RENDERER_DEBUG_PORT', 9222)
  const hostPort = debugPort('DSH_DESKTOP_HOST_INSPECT_PORT', 9230)
  const home = resolve(process.env.DSH_HOME ?? join(DEVELOPMENT_ROOT, 'home'))
  const userData = resolve(process.env.DSH_DESKTOP_USER_DATA_DIR ?? join(DEVELOPMENT_ROOT, 'electron-user-data'))
  const devChannel = desktopChannel(resolveDesktopChannel())
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    DSH_HOME: home,
    DSH_DESKTOP_PRIMARY_RUNTIME_DIR: process.env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR ?? developmentRuntimeDirectory(),
    DSH_DESKTOP_HOST_INSPECT_PORT: String(hostPort),
    DSH_DESKTOP_OPEN_DEVTOOLS: process.env.DSH_DESKTOP_OPEN_DEVTOOLS ?? '1',
    // Dev artwork follows the selected channel; empty means repository-root
    // artwork (the MaoHao channel's home). The shell reads this because src/
    // cannot import the registry — the compiled tree sits one directory
    // deeper, so a package-escaping relative import breaks the bundle.
    DSH_DESKTOP_DEV_CHANNEL_ICONS: devChannel.iconDir ?? '',
    ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? '1',
  }
  // The welcome page reads its login logo from the fixed renderer path; stage the
  // channel's welcome-logo.png there the same way packaging maps it into the asar.
  copyFileSync(
    join(APP_ROOT, 'resources', devChannel.iconDir ?? '', 'welcome-logo.png'),
    join(APP_ROOT, 'renderer', 'assets', 'welcome-logo.png'),
  )
  console.log(`desktop development: DSH_HOME=${home}`)
  console.log(`desktop development: userData=${userData}`)
  console.log(`desktop development: inspectors main=${String(mainPort)}, renderer=${String(rendererPort)}, host=${String(hostPort)}`)
  if (process.platform === 'darwin') {
    const executable = prepareDevelopmentApp({ electron, appRoot: APP_ROOT, directory: DEVELOPMENT_ROOT, home, userData,
      mainPort, rendererPort, hostPort, openDevtools: environment.DSH_DESKTOP_OPEN_DEVTOOLS! })
    await run(executable, [], APP_ROOT, environment)
    return
  }
  await run(electron, [
    `--inspect=127.0.0.1:${String(mainPort)}`,
    `--remote-debugging-port=${String(rendererPort)}`,
    `--user-data-dir=${userData}`,
    APP_ROOT,
  ], APP_ROOT, environment)
}

/**
 * Dev Shengyun backend origin by environment; mirrors the packaging-time table
 * in shengyun-origins.mjs so a dev launch and an installed build of the same
 * environment address the same backend.
 */
const DEV_SHENGYUN_ORIGINS = {
  test: 'https://harness.sonicrhino.cc',
  production: 'https://harnessmaster.sonicrhino.cc',
} as const

/** Patch entries the dev switch owns exclusively; hand edits to other rows survive. */
const DEV_SWITCH_ENTRY_IDS = ['phone-login', 'billing'] as const

/**
 * Resolve DSH_SHENGYUN_ENV (default production) and rewrite the dev home's
 * user patch layer so phone-login and billing address that environment. The
 * switch appends two full entries — it never merges into existing rows — and
 * removes only rows it previously appended, leaving every other user edit in
 * place. The source default equals production, so a production launch removes
 * the entries entirely instead of pinning it.
 */
function applyDevShengyunEnvironment(): void {
  const requested = process.env.DSH_SHENGYUN_ENV
  const environment = requested === undefined || requested === ''
    ? 'production'
    : requested === 'test' || requested === 'production'
      ? requested
      : undefined
  if (environment === undefined) {
    throw new Error(`desktop development: DSH_SHENGYUN_ENV must be test or production (current: ${requested})`)
  }
  const patchPath = join(DEVELOPMENT_ROOT, 'home', 'profiles', 'desktop', 'cordis.patch.yml')
  const lines = existsSync(patchPath)
    ? readFileSync(patchPath, 'utf8').split('\n')
    : ['# Your patch layer for this dsh profile, applied after every bundle layer:',
      '# a top-level YAML array of loader patch entries (id-targeted config',
      '# overrides, disables, and insert lists; `!!js` expressions allowed.']
  // Drop whole top-level `- id: <owned>` entries (id line through to the next top-level `- ` or EOF).
  const kept: string[] = []
  let skipping = false
  for (const line of lines) {
    if (/^- id: /.test(line)) {
      skipping = DEV_SWITCH_ENTRY_IDS.some(id => line === `- id: ${id}`)
      if (skipping) continue
    } else if (skipping && (line === '' || /^#/.test(line) || /^- /.test(line))) {
      if (/^- /.test(line)) skipping = false
      else continue
    } else if (skipping) {
      continue
    }
    kept.push(line)
  }
  if (environment === 'production') {
    writeFileSync(patchPath, kept.join('\n'))
    console.log('desktop development: Shengyun environment = production (harnessmaster.sonicrhino.cc)')
    return
  }
  const origin = DEV_SHENGYUN_ORIGINS[environment]
  const overlay = [
    '- id: phone-login',
    '  name: "@deepseek-ai/dsh-phone-login"',
    '  config:',
    `    baseURL: ${origin}`,
    '- id: billing',
    '  name: "@deepseek-ai/dsh-billing"',
    '  config:',
    `    baseURL: ${origin}`,
  ]
  writeFileSync(patchPath, [...kept.filter((line, index) => index >= kept.length - 1 || line !== ''), ...overlay, ''].join('\n'))
  console.log(`desktop development: Shengyun environment = ${environment} (${origin})`)
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'skip-build': { type: 'boolean', default: false } } })
  if (!values['skip-build']) {
    await runPackageScript('build', REPOSITORY_ROOT)
    await runPackageScript('build', APP_ROOT)
  }
  for (const path of [
    join(APP_ROOT, 'lib', 'main.js'),
    join(REPOSITORY_ROOT, 'apps', 'desktop-host', 'lib', 'index.js'),
  ]) {
    if (!existsSync(path)) throw new Error(`desktop development: missing built artifact ${path}`)
  }
  const version = packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  const pnpmVersion = packageVersion(join(APP_ROOT, 'node_modules', 'pnpm', 'package.json'), 'pnpm package')
  const release: DesktopRelease = {
    schemaVersion: 1,
    version,
    hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
    nodeVersion: execFileSync(createRequire(import.meta.url)('electron') as string, ['-p', 'process.versions.node'],
      { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).trim(),
    pnpmVersion,
  }
  prepareDevelopmentProject({
    projectDir: join(DEVELOPMENT_ROOT, 'project'),
    cliDir: join(REPOSITORY_ROOT, 'apps', 'cli'),
    hostDir: join(REPOSITORY_ROOT, 'apps', 'desktop-host'),
    dependencyDir: join(REPOSITORY_ROOT, 'node_modules', '.pnpm', 'node_modules'),
    release,
    target: resolveDesktopBuildTarget(),
  })
  applyDevShengyunEnvironment()
  await preparePrimaryRuntime()
  await launchElectron()
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
