/**
 * Client-safe phone-login views and pure helpers: the wire projections carry
 * only masked phone numbers, and the views stay free of the HTTP client's
 * transport details.
 * @module @deepseek-ai/dsh-phone-login/types
 */
/** Mainland-China mobile numbers the flow accepts. */
export const MAINLAND_PHONE_PATTERN = /^1[3-9]\d{9}$/u;
/**
 * Whether a phone number is a mainland-China mobile number.
 * @param phone - candidate number, exactly eleven digits.
 * @returns true when the flow accepts the number.
 */
export function isMainlandPhone(phone) {
    return MAINLAND_PHONE_PATTERN.test(phone);
}
/**
 * Mask all but the first three and last four digits.
 * @param phone - accepted phone number.
 * @returns the masked form every view carries.
 */
export function maskPhone(phone) {
    if (phone.length < 8)
        return '*'.repeat(phone.length);
    return `${phone.slice(0, 3)}${'*'.repeat(phone.length - 7)}${phone.slice(-4)}`;
}
//# sourceMappingURL=types.js.map