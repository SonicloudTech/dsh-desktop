/**
 * The single source of truth for this product's installation identity. Every
 * installation-visible identity — data directory, display name, installer
 * identifiers — reads from these constants, so a rebrand changes one file.
 * Chosen values deliberately differ from the open-source DeepSeek Harness
 * defaults so both products coexist on one machine without sharing data,
 * overwriting installs, or merging uninstall entries.
 * @module @deepseek-ai/dsh-product-identity
 */

/** The display name follows the build's distribution channel; absent values keep the default. */
const productName = process.env.DSH_CLIENT_TITLE ?? 'DSH Mouse'

/** Product identity constants; consumers read these, never hardcode elsewhere. */
export const PRODUCT_IDENTITY = {
  /** User-data root directory name under the OS home (`~/<value>`). */
  homeDirName: '.syh',
  /** Product display name on installers, shortcuts, and the About panel. */
  productName,
  /** Electron application name; derives the userData directory on Windows. */
  appName: 'syh-desktop',
  /** Windows reverse-DNS application identifier; owns the install/uninstall entry. */
  appId: 'cc.sinicloud.harness',
  /** macOS bundle identifier. */
  bundleId: 'cc.sinicloud.harness',
} as const
