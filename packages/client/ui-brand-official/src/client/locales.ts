/** Brand dictionary; zh is the key-set source of truth. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'

export const NS = 'brand.official'

/** Channel brand names inlined at bundle time; source reads fall back to the default channel's spellings. */
const BRAND = process.env.DSH_CLIENT_TITLE ?? '贸号Harness'
const BRAND_EN = process.env.DSH_CLIENT_TITLE_EN ?? 'MaoHao Harness'

/** Brand-name dictionary keys. */
export type BrandOfficialKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Brand-name copy. */
    'brand.official': BrandOfficialKey
  }
}

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  brandName: BRAND,
} as const

/** English dictionary, key-identical to the Chinese source of truth. */
export const en: Record<BrandOfficialKey, string> = {
  brandName: BRAND_EN,
}
