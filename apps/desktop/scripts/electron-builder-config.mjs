import { officePackageDirectories } from '../../../scripts/libreoffice-packages.mjs'
import { desktopChannel, resolveDesktopChannel } from '../../../scripts/channels.mjs'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  resolveDesktopAppId,
  resolveMacOSNotarizationEnvironment,
  resolveMacOSSigningEnvironment,
} from './desktop-release-environment.mjs'
import { notarizeMacOSDiskImageArtifact } from './notarize-macos-disk-images.mjs'
import { verifyMacOSSignatureAfterSign } from './verify-macos-signature.mjs'
import {
  createWindowsTokenSigner,
  installWindowsNsisBootstrapSigner,
  resolveWindowsUpdatePublisher,
  scrubWindowsSigningEnvironment,
} from './windows-sign.mjs'
import { resolveDesktopAutoUpdateConfig } from './desktop-auto-update-environment.mjs'
import { resolveDesktopBuildCommit } from './desktop-build-commit.mjs'
import { resolveDesktopBuildVersion } from './desktop-build-version.mjs'
import { desktopArtifactNameTemplate } from './desktop-artifact-name.mjs'
import { resolveDesktopPolicyEnvironment } from './desktop-policy-environment.mjs'
import { desktopTargetBuildPaths, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { installWindowsDirectoryInstaller } from './windows-directory-installer.mjs'
import { preserveWindowsRuntimeSignature, signWindowsCode } from './windows-runtime-signature.mjs'
import { createSimplySignSigner } from './simplysign-signer.mjs'
import { prepareWindowsAsarUnpack, verifyWindowsAsarUnpack } from './windows-asar-unpack.mjs'
import { recordPackagingEvent } from './packaging-run.mjs'
import {
  resolveMacOSAppUpdateFeed,
  verifyMacOSAppUpdateConfig,
  writeMacOSAppUpdateConfig,
} from './macos-app-update-config.mjs'

/**
 * Create electron-builder configuration from one release environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no explicit target is present.
 * @param {string} hostArch - Build-host architecture used when no explicit target is present.
 * @param {string | undefined} preparedRuntime - Verified private dsh tree for installed-update qualification; ordinary releases use the target tree.
 * @param {string | undefined} preparedRuntimeVersion - Version that private tree declares, which qualification rewrites away from the product version.
 * @returns {object} electron-builder configuration.
 */
export function createElectronBuilderConfig(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
  preparedRuntime = undefined,
  preparedRuntimeVersion = undefined,
) {
  const appId = resolveDesktopAppId(env)
  const channel = desktopChannel(resolveDesktopChannel(env))
  // Channel artwork lives under `resources/<iconDir>`; the default channel keeps the repository-root files.
  const iconResource = name => fileURLToPath(new URL(
    channel.iconDir === null ? `../resources/${name}` : `../resources/${channel.iconDir}/${name}`, import.meta.url))
  const policy = resolveDesktopPolicyEnvironment(env)
  const targetPlatform = env.DSH_DESKTOP_TARGET_PLATFORM
  const resolvedPlatform = targetPlatform ?? hostPlatform
  const resolvedArch = env.DSH_DESKTOP_TARGET_ARCH ?? hostArch
  if (env.DSH_DESKTOP_UNSIGNED !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_UNSIGNED)) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED must be 0 or 1')
  }
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  if (unsigned && resolvedPlatform !== 'win32') throw new Error('desktop package: unsigned builds require Windows')
  const packagesMacOS = targetPlatform === 'darwin' || (targetPlatform === undefined && hostPlatform === 'darwin')
  const packagesWindows = resolvedPlatform === 'win32'
  if (resolvedPlatform === 'win32') installWindowsDirectoryInstaller()
  const macOSSigning = packagesMacOS ? resolveMacOSSigningEnvironment(env) : undefined
  if (packagesMacOS) resolveMacOSNotarizationEnvironment(env)
  const buildPaths = desktopTargetBuildPaths(resolveDesktopBuildTarget(env, hostPlatform, hostArch))
  let primaryRuntimeDestination
  let dshDestination
  let windowsCode = []
  const unpack = ['**/*.{node,dylib,dll,so,exe}', '**/*.so.*', '**/spawn-helper', '**/@vscode/ripgrep-*/bin/rg',
    `**/node_modules/@deepseek-ai/libreoffice-kit-${resolvedPlatform}-${resolvedArch}/**/*`,
    // The ScreenTool helper runs as its own process from the unpacked tree, so
    // its non-PE resources (translations, styles) must sit beside it physically.
    '**/deps/lib/screentool/**/*']
  // Runtime signature preservation: a vendor-signed source file keeps its
  // signature through packaging; both signer families share the rule.
  const preserveRuntimeSignature = async path => {
    for (const [sourceRoot, destinationRoot] of [[join(buildPaths.runtime, 'primary-runtime'), primaryRuntimeDestination], [buildPaths.dsh, dshDestination]]) {
      if (destinationRoot !== undefined && await preserveWindowsRuntimeSignature(path, {
        sourceRoot, destinationRoot, runDirectory: env.DSH_DESKTOP_PACKAGING_RUN_DIR,
      })) return true
    }
    return false
  }
  // Unsigned builds may still sign through the Shengyun SimplySign cloud
  // certificate: DSH_DESKTOP_SIMPLYSIGN=1 swaps the SafeNet token signer for a
  // SHA-256 thumbprint-selected cloud signer while keeping unsigned semantics
  // (no updater configuration, -unsigned artifact suffix).
  const simplySign = packagesWindows && unsigned && env.DSH_DESKTOP_SIMPLYSIGN === '1'
  const windowsSigner = packagesWindows && !unsigned
    ? createWindowsTokenSigner({
        certificateFile: env.DSH_DESKTOP_WINDOWS_CER_FILE,
        signTool: env.DSH_DESKTOP_WINDOWS_SIGNTOOL,
        tokenPin: env.DSH_DESKTOP_WINDOWS_TOKEN_PIN,
        keyContainer: env.DSH_DESKTOP_WINDOWS_KEY_CONTAINER,
        preserveSignature: preserveRuntimeSignature,
      })
    : simplySign
      ? createSimplySignSigner({
          signTool: env.DSH_DESKTOP_SIMPLYSIGN_SIGNTOOL,
          thumbprint: env.DSH_DESKTOP_SIMPLYSIGN_THUMBPRINT,
          timestampUrl: env.DSH_DESKTOP_SIMPLYSIGN_TIMESTAMP ?? 'http://timestamp.certum.pl',
          // Signature preservation assumes the SafeNet pre-signed primary
          // runtime; unsigned builds carry no pre-signed sources, so every
          // runtime file takes a real cloud signature instead.
        })
      : undefined
  // The afterSign runtime stage verifies against this certificate thumbprint.
  const signingThumbprint = simplySign
    ? env.DSH_DESKTOP_SIMPLYSIGN_THUMBPRINT
    : packagesWindows && !unsigned
      ? new X509Certificate(readFileSync(env.DSH_DESKTOP_WINDOWS_CER_FILE)).fingerprint.replaceAll(':', '')
      : undefined
  if (windowsSigner !== undefined) {
    installWindowsNsisBootstrapSigner({ sign: windowsSigner })
  }
  const update = unsigned ? undefined : resolveDesktopAutoUpdateConfig(env, resolvedPlatform, resolvedArch)
  if (preparedRuntime !== undefined) buildPaths.dsh = preparedRuntime
  // electron-builder merges extraMetadata into the packaged manifest, so a build version here reaches
  // the artifact names, the update feed, and the installed app.getVersion() the updater compares against.
  const productVersion = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version
  const buildVersion = resolveDesktopBuildVersion(env, productVersion)
  const packaged = resolveDesktopBuildCommit(env)
  return {
    appId,
    protocols: [{ name: channel.brand.zh, schemes: ['dsh'] }],
    extraMetadata: {
      dshDesktopAppId: appId,
      dshMandatoryUpdatePolicy: policy,
      ...buildVersion === productVersion ? {} : { version: buildVersion },
      ...packaged === undefined ? {} : { dshBuildCommit: packaged.commit, dshBuildDirty: packaged.dirty },
    },
    productName: channel.brand.zh,
    // Unsigned builds carry their own suffix so a shared file can never pass for a release artifact;
    // Shengyun test-environment builds carry theirs so a test bundle can never pass for production.
    artifactName: desktopArtifactNameTemplate(env, unsigned),
    directories: { output: unsigned ? buildPaths.unsignedArtifacts : buildPaths.artifacts },
    asar: true,
    electronDist: buildPaths.electron,
    electronFuses: { runAsNode: true },
    beforeBuild: async () => {
      if (resolvedPlatform !== 'win32') return true
      const installerRoot = fileURLToPath(new URL('../installer', import.meta.url))
      const assetsRoot = channel.installerDir === null
        ? join(installerRoot, 'assets')
        : join(installerRoot, 'assets', channel.installerDir)
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('./prepare-windows-installer.ps1', import.meta.url)),
        '-OutputDirectory', join(buildPaths.root, 'installer-ui'),
        '-AssetsDirectory', assetsRoot], {
        env: scrubWindowsSigningEnvironment(env), windowsHide: true,
      })
      if (windowsSigner !== undefined) {
        await windowsSigner({ path: join(buildPaths.root, 'installer-ui', 'window-frame.dll'), hash: 'sha256', isNest: false })
      }
      // A falsy result tells electron-builder to omit its production node_modules collection.
      return true
    },
    files: [
      'lib/main.js',
      // Lazy-import chunks the main bundle resolves at runtime (text-selection,
      // shared koffi); the asar drops any chunk outside this list.
      'lib/*.js',
      'lib/welcome/**/*',
      'lib/preload-app.cjs',
      'lib/preload-mandatory.cjs',
      'lib/preload-platform-account.cjs',
      'lib/preload-text-selection.cjs',
      'lib/preload-update-dialog.cjs',
      'lib/preload-voice-bubble.cjs',
      'lib/preload-welcome.cjs',
      'lib/preload-word-window.cjs',
      'renderer/**/*',
      // The welcome login logo is a channel resource; map it to the fixed renderer
      // path the page reads, since the glob only covers the source renderer tree.
      { from: iconResource('welcome-logo.png'), to: 'renderer/assets/welcome-logo.png' },
      'package.json',
      { from: buildPaths.dsh, to: 'dsh', filter: ['**/*'] },
      // electron-builder excludes a source directory's root node_modules.
      { from: join(buildPaths.dsh, 'node_modules'), to: 'dsh/node_modules', filter: ['**/*'] },
    ],
    asarUnpack: unpack,
    extraResources: [
      { from: buildPaths.runtime, to: 'runtime' },
      ...(packagesMacOS ? [{ from: 'lib/mac-toolbar.dylib', to: 'mac-toolbar.dylib' }] : []),
      { from: iconResource('app-icon.ico'), to: 'app-icon.ico' },
      // Windows tray bitmaps; macOS keeps the Dock and ships no menu bar icon.
      ...(packagesWindows ? [{ from: iconResource('tray-windows.ico'), to: 'tray.ico' }] : []),
    ],
    mac: {
      icon: iconResource('icon-macos.png'),
      category: 'public.app-category.developer-tools',
      // The packaged Mach-O floor today is the node-addon-require-builtin prebuilt at 15.0; the vendor mouse SDK dylibs target 14.0.
      minimumSystemVersion: '15.0',
      identity: macOSSigning?.signingIdentity,
      forceCodeSigning: true,
      hardenedRuntime: true,
      // macOS matches the application locale against this bundle, not Electron Framework resources.
      extendInfo: {
        CFBundleLocalizations: ['en', 'zh_CN'],
        NSMicrophoneUsageDescription: `${channel.brand.zh} uses your microphone to transcribe speech into message drafts.`,
        NSBluetoothAlwaysUsageDescription: `${channel.brand.zh} uses Bluetooth to connect to your uMouse mouse.`,
      },
      entitlements: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      entitlementsInherit: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      // ASAR-unpacked native runtime files are pre-signed; PAK resources are sealed by their enclosing bundle.
      signIgnore: ['/Contents/Resources/app\\.asar\\.unpacked/dsh(?:/|$)', '/Contents/Resources/runtime/primary-runtime(?:/|$)', '\\.pak$'],
      notarize: true,
      target: ['dmg', 'zip'],
    },
    dmg: {
      sign: true,
      writeUpdateInfo: false,
    },
    beforePack: async context => {
      const office = await officePackageDirectories(buildPaths.dsh, { platform: resolvedPlatform, arch: resolvedArch })
      const patterns = office.map(directory => `**/${relative(buildPaths.dsh, directory).split(sep).join('/')}/**/*`)
      const existing = context.packager.config.asarUnpack ?? []
      context.packager.config.asarUnpack = [...(typeof existing === 'string' ? [existing] : existing), ...patterns]
      if (packagesWindows) windowsCode = await prepareWindowsAsarUnpack(context, buildPaths.dsh)
      if (windowsSigner !== undefined) {
        primaryRuntimeDestination = join(context.appOutDir, 'resources', 'runtime', 'primary-runtime')
        dshDestination = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'dsh')
      }
      if (policy === undefined) return
      const { resolveDesktopPolicyConfig } = await import('../lib/types/mandatory-update-policy.js')
      resolveDesktopPolicyConfig(policy)
    },
    afterPack: async context => {
      const { verifyDesktopRuntime } = await import('../lib/types/runtime-tree.js')
      const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
      if (resolvedPlatform === 'darwin' && update !== undefined) {
        await writeMacOSAppUpdateConfig(resourcesDir, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      // The bundled runtime declares whichever version prepared it: the product version for an ordinary
      // release, and a rewritten one for installed-update qualification.
      await verifyDesktopRuntime(buildPaths.dsh,
        preparedRuntimeVersion ?? productVersion, { platform: resolvedPlatform, arch: resolvedArch })
      // Unsigned Windows builds skip electron-builder's afterSign hook.
      if (packagesWindows && unsigned) await verifyWindowsAsarUnpack(buildPaths.dsh, resourcesDir, windowsCode)
    },
    afterSign: async context => {
      if (windowsSigner !== undefined) {
        const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
        if (simplySign) {
          // A few dsh PEs reach the builder's unpack staging unsigned — the
          // cloud-sign stage cannot rewrite ASAR-packaged bytes. Resync each
          // unpacked copy from its signed source so the byte-equality verify
          // holds and the sign pass below sees every file already signed.
          const { readFile, writeFile } = await import('node:fs/promises')
          for (const file of windowsCode) {
            const prepared = await readFile(join(buildPaths.dsh, file))
            const copied = join(resourcesDir, 'app.asar.unpacked', 'dsh', file)
            const packaged = await readFile(copied)
            if (!prepared.equals(packaged)) await writeFile(copied, prepared)
          }
        }
        await signWindowsCode(context.appOutDir, {
          thumbprint: signingThumbprint,
          sign: windowsSigner,
          record: event => recordPackagingEvent(env.DSH_DESKTOP_PACKAGING_RUN_DIR, event),
        })
        await verifyWindowsAsarUnpack(buildPaths.dsh, resourcesDir, windowsCode)
      }
      if (context.electronPlatformName !== 'darwin') return
      const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
      if (update !== undefined) {
        await verifyMacOSAppUpdateConfig(appPath, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      verifyMacOSSignatureAfterSign(context, macOSSigning ?? resolveMacOSSigningEnvironment(env))
    },
    artifactBuildCompleted: artifact => {
      if (!artifact.file.endsWith('.dmg')) return
      return notarizeMacOSDiskImageArtifact(
        artifact,
        env,
        macOSSigning ?? resolveMacOSSigningEnvironment(env),
      )
    },
    win: {
      icon: iconResource('app-icon.ico'),
      forceCodeSigning: !unsigned,
      signtoolOptions: {
        sign: windowsSigner,
        // The SimplySign path has no local certificate file to derive the
        // publisher name from; its unsigned builds carry no updater anyway.
        publisherName: windowsSigner === undefined ? undefined
          : simplySign ? env.DSH_DESKTOP_SIMPLYSIGN_PUBLISHER
            : resolveWindowsUpdatePublisher(env.DSH_DESKTOP_WINDOWS_CER_FILE),
        signingHashAlgorithms: ['sha256'],
      },
      target: ['nsis'],
    },
    linux: {
      category: 'Development',
      target: ['AppImage'],
    },
    nsis: {
      installerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      uninstallerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      include: fileURLToPath(new URL('./installer.nsh', import.meta.url)),
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: false,
      installerLanguages: ['en_US', 'zh_CN'],
      differentialPackage: true,
    },
    detectUpdateChannel: false,
    publish: update === undefined ? null : [{ provider: 'generic', url: update.publicUrl, channel: 'nightly' }],
  }
}
