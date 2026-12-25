import { defineConfig } from 'tsdown'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { repositoryClientBuildEnvironment, resolveClientBuildEnvironment } from '../../scripts/client-build-environment.ts'
import { packagedImportsPlugin } from './scripts/desktop-bundle-imports.mjs'

// This config runs after the workspace tsdown pass, not inside it: the main bundle inlines
// workspace devDependencies from their lib/ output, which the concurrent workspace pass does
// not order ahead of this package (root package.json build:lib:host).
const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  dependencies: Record<string, string>
}
/** electron-builder ships the manifest `dependencies` next to the main bundle; Electron provides `electron` and Node. */
const mainProcessImports = { packages: new Set(['electron', ...Object.keys(manifest.dependencies)]), nodeBuiltins: true }
/**
 * The `require` polyfill of a sandboxed preload resolves only these modules
 * (Electron: Process Sandboxing, "Preload scripts").
 */
const preloadImports = { packages: new Set(['electron', 'events', 'timers', 'url']), nodeBuiltins: false }

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** Use the client environment this build already received, otherwise the repository's own version and commit. */
const clientEnvironment = resolveClientBuildEnvironment(process.env.DSH_CLIENT_VERSION === undefined
  ? repositoryClientBuildEnvironment(REPOSITORY_ROOT, process.env)
  : process.env)
const clientVersion = clientEnvironment.DSH_CLIENT_VERSION
if (clientVersion === undefined) throw new Error('desktop build: the client environment carries no DSH_CLIENT_VERSION')

/** Inline the one public build value the Node entry reads; every other variable stays a runtime lookup. */
const clientVersionDefine = { 'process.env.DSH_CLIENT_VERSION': JSON.stringify(clientVersion) }
/** Inline the channel brand names and mark kind the Electron shell's renderer reads; absent values keep the runtime fallback. */
const brandDefines: Record<string, string> = {}
if (clientEnvironment.DSH_CLIENT_TITLE !== undefined) {
  brandDefines['process.env.DSH_CLIENT_TITLE'] = JSON.stringify(clientEnvironment.DSH_CLIENT_TITLE)
}
if (clientEnvironment.DSH_CLIENT_TITLE_EN !== undefined) {
  brandDefines['process.env.DSH_CLIENT_TITLE_EN'] = JSON.stringify(clientEnvironment.DSH_CLIENT_TITLE_EN)
}
if (clientEnvironment.DSH_CLIENT_MARK_KIND !== undefined) {
  brandDefines['process.env.DSH_CLIENT_MARK_KIND'] = JSON.stringify(clientEnvironment.DSH_CLIENT_MARK_KIND)
}
const shellDefines = { ...clientVersionDefine, ...brandDefines }

export default defineConfig([
  {
    entry: ['lib/types/command-manager-entry.js'],
    plugins: [packagedImportsPlugin({ packages: new Set(), nodeBuiltins: true })],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    codeSplitting: false,
    deps: { alwaysBundle: ['@deepseek-ai/dsh-atomic-write'] },
  },
  {
    entry: ['lib/types/main.js'],
    plugins: [packagedImportsPlugin(mainProcessImports)],
    define: shellDefines,
    onSuccess: async () => {
      if (process.platform === 'darwin') {
        execFileSync('xcrun', ['clang', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=15.0',
          '-fobjc-arc', '-O2', '-dynamiclib', '-framework', 'Cocoa', '-framework', 'WebKit', '-framework', 'QuartzCore',
          '-install_name', '@rpath/mac-toolbar.dylib', 'src/text-selection/mac-toolbar.m', 'src/text-selection/mac-result.m',
          'src/text-selection/mac-selection-pointer.m', '-o', 'lib/mac-toolbar.dylib'],
          { cwd: new URL('.', import.meta.url), stdio: 'inherit' })
      }
      await build({
        configFile: false,
        plugins: [{
          name: 'desktop-brand-font',
          async generateBundle() {
            for (const name of ['brand-font.css', 'montserrat-regular.woff2', 'montserrat-light.woff2', 'montserrat-medium.woff2', 'Montserrat-OFL.txt']) {
              this.emitFile({
                type: 'asset',
                fileName: name,
                source: await readFile(new URL(`../../packages/client/ui-theme/src/styles/${name}`, import.meta.url)),
              })
            }
          },
        }],
        root: fileURLToPath(new URL('.', import.meta.url)),
        esbuild: { jsx: 'automatic' },
        // The empty-object base mirrors clientBuildEnvironmentDefines on the
        // web side: brand references stay undefined (default branding) in a
        // dev build whose environment carries no channel values, instead of
        // leaving a raw `process.env` read for the sandboxed renderer to crash on.
        define: { 'process.env': '{}', 'process.env.NODE_ENV': JSON.stringify('production'), ...brandDefines },
        build: {
          outDir: 'lib/welcome',
          emptyOutDir: true,
          lib: {
            entry: 'src/client/welcome.tsx',
            formats: ['iife'],
            name: 'DesktopWelcome',
            fileName: () => 'welcome.js',
            cssFileName: 'welcome',
          },
        },
      })
    },
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    deps: { neverBundle: ['electron'] },
  },
  ...(['preload-app', 'preload-welcome', 'preload-voice-bubble', 'preload-word-window', 'preload-platform-account', 'preload-mandatory', 'preload-update-dialog', 'preload-text-selection'] as const).map(name => ({
    // Sandboxed Electron preloads run as CommonJS even though the application package is ESM.
    entry: { [name]: `lib/types/${name}.js` },
    plugins: [packagedImportsPlugin(preloadImports)],
    // The welcome preload carries the shell locale, whose brand strings are build-time constants.
    define: { 'process.env.NODE_ENV': JSON.stringify('production'), ...brandDefines },
    outDir: 'lib',
    format: 'cjs' as const,
    codeSplitting: false,
    platform: 'node' as const,
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    deps: { neverBundle: ['electron'] },
  })),
])
