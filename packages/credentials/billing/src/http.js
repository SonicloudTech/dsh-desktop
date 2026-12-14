/** @returns a string field or undefined, never coercing. */
const stringOr = (value) => (typeof value === 'string' ? value : undefined);
/** @returns a finite number field or undefined, never coercing. */
const numberOr = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
/** Shape one payConfigs row. */
function payConfigOf(row) {
    return {
        payChannel: stringOr(row.payChannel) ?? '',
        remark: stringOr(row.remark) ?? '',
        status: numberOr(row.status) ?? 0,
    };
}
/** Shape one package row, validating the fields the surface renders. */
function packageOf(row, message) {
    const id = numberOr(row.id);
    const title = stringOr(row.title);
    const price = numberOr(row.price);
    const originalPrice = numberOr(row.originalPrice);
    const points = numberOr(row.points);
    if (id === undefined || title === undefined || price === undefined || originalPrice === undefined || points === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: message('package row missing id/title/price/originalPrice/points') } };
    }
    return { ok: true, value: { id, title, price, originalPrice, points, status: numberOr(row.status) ?? 1 } };
}
/** Shape one point-package row, validating the usage-card fields. */
function pointPackageOf(row, message) {
    const id = numberOr(row.id);
    const title = stringOr(row.title);
    const points = numberOr(row.points);
    const remaining = numberOr(row.remaining);
    if (id === undefined || title === undefined || points === undefined || remaining === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: message('point package row missing id/title/points/remaining') } };
    }
    const expireTime = stringOr(row.expireTime);
    return {
        ok: true,
        value: {
            id, title, points, remaining,
            consumed: numberOr(row.consumed) ?? 0,
            expireTime: expireTime === undefined || expireTime === '' ? null : expireTime,
            expired: row.expired === true,
            source: stringOr(row.source) ?? '',
        },
    };
}
/** Shape one order row, validating the lifecycle fields. */
function orderOf(row, message) {
    const orderNo = stringOr(row.orderNo);
    const createTime = stringOr(row.createTime);
    if (orderNo === undefined || createTime === undefined) {
        return { ok: false, failure: { kind: 'rejected', message: message('order row missing orderNo/createTime') } };
    }
    return {
        ok: true,
        value: {
            orderNo,
            packageId: numberOr(row.packageId) ?? 0,
            packageTitle: stringOr(row.packageTitle) ?? '',
            payChannel: stringOr(row.payChannel) ?? '',
            codeUrl: stringOr(row.codeUrl) ?? '',
            amount: numberOr(row.amount) ?? 0,
            originalPrice: numberOr(row.originalPrice) ?? 0,
            points: numberOr(row.points) ?? 0,
            status: numberOr(row.status) ?? -1,
            paidTime: stringOr(row.paidTime) ?? null,
            createTime,
        },
    };
}
/** Parse `data` as a record array, rejecting anything else. */
function rowsOf(data, message) {
    if (!Array.isArray(data))
        return { ok: false, failure: { kind: 'rejected', message: message('response data is not a list') } };
    for (const row of data) {
        if (typeof row !== 'object' || row === null) {
            return { ok: false, failure: { kind: 'rejected', message: message('list row is not an object') } };
        }
    }
    return { ok: true, value: data };
}
/** Parse `data` as `{list, total}`. */
function pageOf(data, message) {
    const record = data;
    if (typeof record !== 'object' || record === null || !Array.isArray(record.list)) {
        return { ok: false, failure: { kind: 'rejected', message: message('response missing list') } };
    }
    return { ok: true, value: { list: record.list, total: numberOr(record.total) ?? 0 } };
}
/**
 * Read the SN the payConfigs and order endpoints require from the login token
 * payload (`mouse_<base64url>.sig` carries `{id, sn, …}`).
 * @param token - the live session token.
 * @returns the SN, or undefined when absent or undecodable.
 */
export function decodeSnFromToken(token) {
    const stripped = token.startsWith('mouse_') ? token.slice('mouse_'.length) : token;
    const payload = stripped.split('.')[0];
    if (payload === undefined || payload === '')
        return undefined;
    try {
        const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        const sn = stringOr(decoded.sn);
        return sn === undefined || sn === '' ? undefined : sn;
    }
    catch {
        return undefined;
    }
}
/** Failure copy naming the endpoint, shared by every parser here. */
const why = (endpoint) => (reason) => `${endpoint}: ${reason}`;
/**
 * Read the SN's company payment channels.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param sn - the device SN the config resolves by.
 */
export async function fetchPayConfigs(client, token, sn) {
    const message = why('payConfigs');
    return client.request('POST', 'api/company.sn/payConfigs', JSON.stringify({ sn }), token, (data) => {
        const record = data;
        if (typeof record !== 'object' || record === null || !Array.isArray(record.configs)) {
            return { ok: false, failure: { kind: 'rejected', message: message('response missing configs') } };
        }
        return {
            ok: true,
            value: {
                configs: record.configs.map(row => payConfigOf(typeof row === 'object' && row !== null ? row : {})),
                fallback: record.fallback === true,
            },
        };
    });
}
/**
 * Read the purchasable credit packages, sale rows only.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 */
export async function fetchPackages(client, token) {
    const message = why('package/list');
    return client.request('GET', 'api/package/list', undefined, token, (data) => {
        const rows = rowsOf(data.list, message);
        if (!rows.ok)
            return rows;
        const out = [];
        for (const row of rows.value) {
            const parsed = packageOf(row, message);
            if (!parsed.ok)
                return parsed;
            if (parsed.value.status === 1)
                out.push(parsed.value);
        }
        return { ok: true, value: out };
    });
}
/**
 * Read one page of the account's live point packages.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param page - 1-based page number.
 */
export async function fetchPointPackages(client, token, page) {
    const message = why('pointPackages');
    return client.request('GET', `api/user.token/pointPackages?page=${String(page)}&pageSize=20`, undefined, token, (data) => {
        const page0 = pageOf(data, message);
        if (!page0.ok)
            return page0;
        const out = [];
        for (const row of page0.value.list) {
            const parsed = pointPackageOf(row, message);
            if (!parsed.ok)
                return parsed;
            out.push(parsed.value);
        }
        return { ok: true, value: { list: out, total: page0.value.total } };
    });
}
/**
 * Create one recharge order for a package and channel.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param sn - the device SN the order binds.
 * @param packageId - the package row id.
 * @param payChannel - the channel key from payConfigs.
 */
export async function postCreateOrder(client, token, sn, packageId, payChannel) {
    const message = why('order/create');
    return client.request('POST', 'api/order/create', JSON.stringify({ packageId, payChannel, sn }), token, (data) => {
        const record = data;
        if (typeof record !== 'object' || record === null) {
            return { ok: false, failure: { kind: 'rejected', message: message('response is not an object') } };
        }
        return orderOf(record, message);
    });
}
/**
 * Read one order's payment status.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param orderNo - the order identifier.
 */
export async function fetchOrderStatus(client, token, orderNo) {
    const message = why('order/status');
    return client.request('GET', `api/order/status?orderNo=${encodeURIComponent(orderNo)}`, undefined, token, (data) => {
        const record = data;
        if (typeof record !== 'object' || record === null) {
            return { ok: false, failure: { kind: 'rejected', message: message('response is not an object') } };
        }
        return orderOf({ ...record, createTime: record.createTime ?? '' }, message);
    });
}
/**
 * Read one page of the account's orders, newest page first.
 * @param client - the shared envelope client.
 * @param token - the live session token.
 * @param page - 1-based page number.
 */
export async function fetchOrders(client, token, page) {
    const message = why('order/list');
    return client.request('GET', `api/order/list?page=${String(page)}&pageSize=20`, undefined, token, (data) => {
        const page0 = pageOf(data, message);
        if (!page0.ok)
            return page0;
        const out = [];
        for (const row of page0.value.list) {
            const parsed = orderOf(row, message);
            if (!parsed.ok)
                return parsed;
            out.push(parsed.value);
        }
        return { ok: true, value: { list: out, total: page0.value.total } };
    });
}
//# sourceMappingURL=http.js.map