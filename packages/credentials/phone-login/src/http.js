/**
 * Shengyun user-backend HTTP client for phone login: the client-facing
 * endpoints over the shared `{code,msg,data,time}` envelope. `code=1` succeeds,
 * `0` fails, `4001` means the token died; `refreshToken` additionally reports
 * `error_code` on both outcomes and only `error_code===0` succeeds.
 * @module @deepseek-ai/dsh-phone-login/http
 */
/** Durations and absolute timestamps differ by three orders of magnitude; the boundary is stable. */
const ABSOLUTE_EXPIRE_FLOOR = 100_000_000;
/**
 * Normalize an `expire` field to an absolute epoch-milliseconds deadline.
 * `phoneLogin` reports a duration in seconds while `refreshToken` reports an
 * absolute epoch-seconds timestamp; anything at or above the floor reads as
 * absolute, everything below as a duration.
 * @param expire - the endpoint's `expire` field, seconds either way.
 * @param nowMs - the client clock the duration variant anchors to.
 * @returns the deadline in epoch milliseconds.
 */
export function resolveExpireMs(expire, nowMs) {
    return expire >= ABSOLUTE_EXPIRE_FLOOR ? expire * 1000 : nowMs + expire * 1000;
}
/** The lifetime assumed when nothing names one, seconds; tokens ship 30-day expiries. */
const FALLBACK_LIFETIME_SECONDS = 30 * 86_400;
/**
 * Read the absolute expiry inside a `mouse_` token's base64url payload.
 * @param token - a session token from `phoneLogin` or `refreshToken`.
 * @returns epoch seconds, absent when the payload does not decode to one.
 */
function tokenExpSeconds(token) {
    if (!token.startsWith('mouse_'))
        return undefined;
    const payload = token.slice('mouse_'.length).split('.')[0];
    if (payload === undefined || payload === '')
        return undefined;
    try {
        const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return typeof decoded.exp === 'number' ? decoded.exp : undefined;
    }
    catch {
        return undefined;
    }
}
/**
 * Resolve a session deadline from every shape the endpoints have served: an
 * explicit numeric `expire` first (documented, duration or absolute), then the
 * token payload's own `exp`, then the documented 30-day lifetime.
 * @param token - the session token the response carried.
 * @param record - the endpoint's `data` object.
 * @param nowMs - the client clock, epoch milliseconds.
 * @returns the deadline in epoch milliseconds.
 */
function resolveSessionDeadlineMs(token, record, nowMs) {
    const user = record.user;
    for (const source of [record.expire, typeof user === 'object' && user !== null && !Array.isArray(user) ? user.expire : undefined]) {
        if (typeof source === 'number')
            return resolveExpireMs(source, nowMs);
    }
    const exp = tokenExpSeconds(token);
    if (exp !== undefined)
        return exp * 1000;
    return nowMs + FALLBACK_LIFETIME_SECONDS * 1000;
}
/** Parse the shared envelope body; throws only on non-JSON transport output. */
async function parseEnvelope(response) {
    const body = (await response.json());
    return {
        code: typeof body.code === 'number' ? body.code : Number.NaN,
        msg: typeof body.msg === 'string' ? body.msg : '',
        data: 'data' in body ? body.data : undefined,
        ...(typeof body.error_code === 'number' ? { errorCode: body.error_code } : {}),
        ...(typeof body.error_msg === 'string' ? { errorMsg: body.error_msg } : {}),
    };
}
/** The Shengyun client; one instance serves the whole plugin lifetime. */
export class ShengyunClient {
    internals;
    /**
     * @param internals - origin, clock, and fetch seams.
     */
    constructor(internals) {
        this.internals = internals;
    }
    /**
     * Fetch one graphic captcha. The endpoint serves the raw PNG body with the
     * key in the `Key` response header — no JSON envelope. The image becomes a
     * base64 data URL so it crosses the RPC and IPC boundaries as a string.
     * @returns the image payload and its key, or the classified failure.
     */
    async getCaptcha() {
        let response;
        try {
            response = await this.internals.fetch(`${this.internals.baseURL}/api/ajax/getCaptcha`, { method: 'GET' });
        }
        catch {
            return { ok: false, failure: { kind: 'network' } };
        }
        if (!response.ok)
            return { ok: false, failure: { kind: 'network' } };
        // Read the key from direct get() first, then fall back to a case-insensitive
        // forEach scan — some fetch implementations normalize custom header names
        // differently between environments.
        let key = response.headers.get('key');
        if (key === null || key === '') {
            response.headers.forEach((value, name) => {
                if (name.toLowerCase() === 'key' && value !== '' && key === null)
                    key = value;
            });
        }
        if (key === null || key === '') {
            return { ok: false, failure: { kind: 'rejected', message: 'captcha response missing key header' } };
        }
        try {
            const buffer = new Uint8Array(await response.arrayBuffer());
            // Node's Buffer handles the full 0-255 range without btoa's binary-string quirks.
            const base64 = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).toString('base64');
            return { ok: true, value: { image: `data:${response.headers.get('content-type') ?? 'image/png'};base64,${base64}`, key } };
        }
        catch {
            return { ok: false, failure: { kind: 'network' } };
        }
    }
    /**
     * Send the SMS code after the server validates the graphic captcha answer.
     * @param phone - full mainland-China mobile number.
     * @param key - the captcha key from {@link getCaptcha}.
     * @param code - the user's answer to the captcha image.
     * @returns success, or the classified failure.
     */
    async sendSms(phone, key, code) {
        const form = new FormData();
        form.set('phone', phone);
        form.set('event', 'captcha');
        form.set('key', key);
        form.set('code', code);
        return this.call('POST', 'api/user.sms/send', form, undefined, () => ({ ok: true, value: null }));
    }
    /**
     * Exchange the SMS code for a session token.
     * @param phone - full mainland-China mobile number.
     * @param captcha - the SMS code the user received.
     * @returns the opened session, or the classified failure.
     */
    async phoneLogin(phone, captcha) {
        const form = new FormData();
        form.set('phone', phone);
        form.set('captcha', captcha);
        return this.call('POST', 'api/user.user/phoneLogin', form, undefined, (data) => {
            const record = data;
            const token = firstString(record, ['token']);
            if (token === undefined) {
                // The server's `msg` reads "success" here; name the gap instead.
                return { ok: false, failure: { kind: 'rejected', message: `login response missing token; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } };
            }
            return { ok: true, value: { token, expiresAt: resolveSessionDeadlineMs(token, record, this.internals.now()) } };
        });
    }
    /**
     * Read the account facade for the settings surface.
     * @param token - the live session token.
     * @returns the masked phone and membership projection, or the failure.
     */
    async userinfo(token) {
        return this.call('GET', 'api/user.user/userinfo', undefined, token, (data) => {
            const record = data;
            const user = record.user;
            const rawPhone = user !== undefined && typeof user.phone === 'string' ? user.phone : undefined;
            if (user === undefined || rawPhone === undefined) {
                return { ok: false, failure: { kind: 'rejected', message: `userinfo response missing user.phone; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } };
            }
            // The membership block is snake_case in the docs and the user record
            // behind it already ships camelCase; accept both spellings.
            const membership = record.membership;
            const trialRemaining = [membership?.trial_remaining, membership?.trialRemaining].find(value => typeof value === 'number');
            return {
                ok: true,
                value: {
                    phone: maskPhone(rawPhone),
                    membership: {
                        membershipRequired: membership?.membership_required === true || membership?.membershipRequired === true,
                        isMember: membership?.is_member === true || membership?.isMember === true,
                        expireTime: firstString(membership ?? {}, ['expire_time', 'expireTime']) ?? null,
                        trialRemaining: typeof trialRemaining === 'number' ? trialRemaining : 0,
                    },
                },
            };
        });
    }
    /**
     * Renew the session token. Success requires `code===1` AND `error_code===0`;
     * every non-zero `error_code` (1004 account disabled, …) fails here.
     * @param token - the token being renewed.
     * @returns the renewed session, or the failure (token-expired among them).
     */
    async refreshToken(token) {
        const body = JSON.stringify({ token });
        return this.call('POST', 'api/user.user/refreshToken', body, token, (data) => {
            const record = data;
            const next = firstString(record, ['token']);
            if (next === undefined) {
                return { ok: false, failure: { kind: 'rejected', message: `refresh response missing token; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } };
            }
            return { ok: true, value: { token: next, expiresAt: resolveSessionDeadlineMs(next, record, this.internals.now()) } };
        }, { 'content-type': 'application/json' });
    }
    /**
     * Read the SN-entitled chat-model catalog for every requested SN in one
     * call. Rows carry the wire id, display label, and the per-model direct-dial
     * fields (`baseUrl`/`apiKey`) the server ships, plus the outer gateway `url`,
     * because consumers project the catalog onto direct-dial routes. One wire
     * name arrives once: the backend dedupes by its numeric row id, so this side
     * keeps the highest-weight entry per wire id. `invalid_sns` rows are
     * reported back verbatim; the caller decides whether surviving rows serve.
     * @param token - the live session token.
     * @param sns - device serial numbers, comma-joined into one request.
     * @returns the enabled merged catalog weigh-descending, or the classified failure.
     */
    async companySnModels(token, sns) {
        const body = JSON.stringify({ sn: sns.join(',') });
        return this.call('POST', 'api/company.sn/models', body, token, (data) => {
            const record = data;
            const reported = new Set(Array.isArray(record.invalid_sns)
                ? record.invalid_sns.filter((value) => typeof value === 'string')
                : []);
            const invalidSns = sns.filter(sn => reported.has(sn));
            const url = firstString(record, ['url']);
            const rows = Array.isArray(record.models) ? record.models : [];
            const models = [];
            for (const row of rows) {
                if (row === null || typeof row !== 'object' || Array.isArray(row))
                    continue;
                const entry = row;
                if (entry.status !== 1)
                    continue;
                const id = typeof entry.model === 'string' && entry.model !== '' ? entry.model : undefined;
                if (id === undefined)
                    continue;
                const baseUrl = typeof entry.baseUrl === 'string' && entry.baseUrl !== '' ? entry.baseUrl : undefined;
                const apiKey = typeof entry.apiKey === 'string' && entry.apiKey !== '' ? entry.apiKey : undefined;
                models.push({
                    id,
                    name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : id,
                    weigh: typeof entry.weigh === 'number' ? entry.weigh : 0,
                    ...(baseUrl === undefined ? {} : { baseUrl }),
                    ...(apiKey === undefined ? {} : { apiKey }),
                });
            }
            models.sort((a, b) => b.weigh - a.weigh);
            // The backend merges per-company lists deduplicating by its numeric row
            // id, so one wire name can arrive twice; the first (highest-weight)
            // entry wins or the route registry rejects the whole catalog.
            const seen = new Set();
            const unique = [];
            for (const model of models) {
                if (seen.has(model.id))
                    continue;
                seen.add(model.id);
                unique.push(model);
            }
            return { ok: true, value: { models: unique, invalidSns, ...(url === undefined ? {} : { url }) } };
        }, { 'content-type': 'application/json' });
    }
    /**
     * Grant one ASR voice token from the open-platform endpoint. This endpoint
     * does not ride the shared envelope: it reports success as `code=0` (the
     * rest of the backend uses `1`) and answers `data.token` plus an absolute
     * `expire_time` in seconds — the stream accepts the token directly, no
     * local signature exchange.
     * @param token - the live session token.
     * @returns the granted voice token with its deadline, or the failure.
     */
    async openSignGenerate(token) {
        let response;
        try {
            response = await this.internals.fetch(`${this.internals.baseURL}/api/open.sign/generate`, {
                method: 'POST',
                headers: { token, 'content-type': 'application/json' },
                body: '{}',
            });
        }
        catch {
            return { ok: false, failure: { kind: 'network' } };
        }
        if (!response.ok)
            return { ok: false, failure: { kind: 'network' } };
        let body;
        try {
            body = await response.json();
        }
        catch {
            return { ok: false, failure: { kind: 'network' } };
        }
        const code = typeof body.code === 'number' ? body.code : Number.NaN;
        if (code === 4001)
            return { ok: false, failure: { kind: 'token-expired' } };
        const data = body.data;
        const grant = data !== null && typeof data === 'object' && !Array.isArray(data) && typeof data.token === 'string'
            ? data.token
            : undefined;
        if ((code !== 0 && code !== 1) || grant === undefined || grant === '') {
            const message = typeof body.msg === 'string' && body.msg !== '' ? body.msg : `code=${String(code)}`;
            return { ok: false, failure: { kind: 'rejected', message } };
        }
        const expire = data;
        const expiresAt = typeof expire.expire_time === 'number' && Number.isFinite(expire.expire_time)
            ? resolveExpireMs(expire.expire_time, this.internals.now())
            : this.internals.now() + 3_600_000;
        return { ok: true, value: { token: grant, expiresAt } };
    }
    /**
     * One generic authorized call for sibling services that share this client's
     * envelope (code/4001/error_code) but own their endpoints — the billing
     * service is the first consumer. `parse` turns the endpoint `data` into its
     * typed value under the same failure classification every built-in method
     * uses.
     * @param method - HTTP verb.
     * @param path - endpoint path under the base origin.
     * @param body - request body, or undefined for none.
     * @param token - the live session token.
     * @param parse - turns the envelope `data` into the endpoint value.
     * @returns the parsed payload or the classified failure.
     */
    request(method, path, body, token, parse) {
        return this.call(method, path, body, token, parse);
    }
    /**
     * Read the token-account balance for the settings assets card.
     * @param token - the live session token.
     * @returns the balance with lifetime totals, or the failure.
     */
    async balance(token) {
        return this.call('GET', 'api/user.token/balance', undefined, token, (data) => {
            const record = data;
            if (typeof record.balance !== 'number' || typeof record.totalRecharge !== 'number' || typeof record.totalConsumed !== 'number') {
                return { ok: false, failure: { kind: 'rejected', message: `balance response missing fields; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } };
            }
            return { ok: true, value: { balance: record.balance, points: typeof record.points === 'number' ? record.points : 0, totalRecharge: record.totalRecharge, totalConsumed: record.totalConsumed } };
        });
    }
    /**
     * Read one page of the token-account ledger (recharge/consume/adjust rows,
     * newest first).
     * @param token - the live session token.
     * @param page - 1-based page number.
     * @param pageSize - rows per page (server default 20, max 100).
     * @returns the page's rows and the full total, or the failure.
     */
    async records(token, page, pageSize) {
        return this.call('GET', `api/user.token/records?page=${String(page)}&pageSize=${String(pageSize)}`, undefined, token, (data) => {
            const record = data;
            const list = record.list;
            if (!Array.isArray(list) || typeof record.total !== 'number') {
                return { ok: false, failure: { kind: 'rejected', message: `records response missing list/total; data keys: ${Object.keys(record).join(', ') || '(empty)'}` } };
            }
            const rows = [];
            for (const entry of list) {
                if (typeof entry !== 'object' || entry === null) {
                    return { ok: false, failure: { kind: 'rejected', message: 'records response list row is not an object' } };
                }
                const row = entry;
                const changeType = row.changeType;
                if (changeType !== 'recharge' && changeType !== 'consume' && changeType !== 'admin_adjust' && changeType !== 'migrate') {
                    return { ok: false, failure: { kind: 'rejected', message: `records response row has unknown changeType ${String(changeType)}` } };
                }
                if (typeof row.changeAmount !== 'number' || typeof row.balanceAfter !== 'number' || typeof row.createTime !== 'string') {
                    return { ok: false, failure: { kind: 'rejected', message: 'records response row missing changeAmount/balanceAfter/createTime' } };
                }
                rows.push({
                    changeType,
                    changeAmount: row.changeAmount,
                    points: typeof row.points === 'number' ? row.points : 0,
                    balanceAfter: row.balanceAfter,
                    modelId: typeof row.modelId === 'number' && row.modelId !== 0 ? row.modelId : null,
                    packageId: typeof row.packageId === 'number' && row.packageId !== 0 ? row.packageId : null,
                    orderId: typeof row.orderId === 'number' && row.orderId !== 0 ? row.orderId : null,
                    remark: typeof row.remark === 'string' ? row.remark : '',
                    createTime: row.createTime,
                });
            }
            return { ok: true, value: { list: rows, total: record.total } };
        });
    }
    /**
     * End the session server-side; callers treat every failure as best-effort.
     * @param token - the token being retired.
     * @returns success, or the classified failure.
     */
    async logout(token) {
        return this.call('POST', 'api/user.user/logout', undefined, token, () => ({ ok: true, value: null }));
    }
    /** One request through the shared envelope; `parse` turns `data` into the endpoint value. */
    async call(method, path, body, token, parse, extraHeaders) {
        let response;
        try {
            response = await this.internals.fetch(`${this.internals.baseURL}/${path}`, {
                method,
                ...(body === undefined ? {} : { body }),
                headers: {
                    ...(token === undefined ? {} : { token }),
                    ...extraHeaders,
                },
            });
        }
        catch {
            return { ok: false, failure: { kind: 'network' } };
        }
        if (!response.ok)
            return { ok: false, failure: { kind: 'network' } };
        let envelope;
        try {
            envelope = await parseEnvelope(response);
        }
        catch {
            return { ok: false, failure: { kind: 'network' } };
        }
        if (envelope.code === 4001)
            return { ok: false, failure: { kind: 'token-expired' } };
        if (envelope.code !== 1)
            return { ok: false, failure: { kind: 'rejected', message: envelope.msg || 'request rejected' } };
        if (envelope.errorCode !== undefined && envelope.errorCode !== 0) {
            // These envelopes keep msg=success; error_msg owns the reason, and a bare
            // `error_code N` must replace it when error_msg is empty.
            return { ok: false, failure: { kind: 'rejected', message: envelope.errorMsg || `error_code ${String(envelope.errorCode)}`, errorCode: envelope.errorCode } };
        }
        return parse(envelope.data, envelope);
    }
}
/** Read the first present string field among candidates. */
function firstString(source, names) {
    for (const name of names) {
        if (typeof source[name] === 'string')
            return source[name];
    }
    return undefined;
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
//# sourceMappingURL=http.js.map