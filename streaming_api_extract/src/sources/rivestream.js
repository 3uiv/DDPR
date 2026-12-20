import crypto from 'node:crypto';
import { USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://www.rivestream.app';
const ROOT_KEY = Buffer.from('rv_ppr_9f4c2e8a71b0d635_prod_v2', 'utf8');
const RIVE_GLOBAL = '__rive_global__';

const RIVE_KEYS = [
    'k9Vx2mQp7LzR4nWt', 'bH8cY3jFs6KdP1qN', 'wE5tG9uMx2ZaC7vB', 'pJ4rN8yHk1WqL6sD',
    'mT7zX3bVc9FnQ2gK', 'dR6vP1wMs8LhY4jZ', 'nC9kB5fGt2QxJ7pW', 'qL3sW8dNy6ZmH1vR',
    'gM2hJ7pKc4VbT9xF', 'zF4qD6nRx1PwK8mL', 'xN8wT2kVb5YcG3hJ', 'vK1pM6zQs9RdF4nW',
    'jP5yL9hBc3XtN7mK', 'cW7gR4vKf2MnZ8qP', 'hZ3nQ8xJm6KpD1sV', 'tB6fK1cWp9HvL4yN',
    'rY9dM4sGx7JqP2wC', 'sQ2vN7bTz5LkW8fH', 'fX4mH9kPd1ZcR6jB', 'yG8pC3wVn4QtM7sK',
    'uD5jW2fLq8BxN9rT', 'aV1zR6nKg3HpY5mC', 'eK7tB4yMx9WsF2qL', 'iN3cP8vJd6QrH1wZ',
    'oS6xG1mKt4ZbV7pN', 'lH9wF5qRc2YnK8dM', 'mZ4bT7pNx1VkJ6sG', 'pQ8kL3dWv6CfR9hY',
    'nR2vY6jHs5MxB4tK', 'wG5cM9zQp8LdN1xF', 'kD7fH2nWr4PqT6vB', 'bJ1xK8sVm3ZcL9yP',
    'tM6qW4gNd7RpH2fC', 'vC9pZ1kTx5JnY8wS', 'hL3rF7vMb2QdK6nG', 'zP8yN4cJx9WtB1mR',
    'xS2dV6hKq3GfM7pL', 'qT5mR9wBc1ZpN4kY', 'gK1nJ7fPx8HvC3sW', 'dW4zB2tLm6YqR9vN',
    'rF8hQ5pKd3MxT1cJ', 'sN6vC1yWg9ZpL4bM', 'fB3kM8xRt2QnH7wP', 'yP7jD4nVs5KcF9gL',
    'uQ9wT6mZb1RxN3hK', 'aM2cL5pGf8JdV4yS', 'eR4xH1kWn7BtP6qZ', 'iV8fK3sYq2MpC9nD',
    'oW5nG7vJc4LzT1rB', 'lZ1pS9dKm6YxH8fQ', 'cN7tR3bWx5QpM2vJ', 'jK4mF8yHc1VnD6sL',
    'wB9qP2gZt7RfK3xM', 'nY6hV4kNs8CdL1pW', 'pD3zM7wGx2TqJ9fR', 'kX8cB5nKp4VmH6yT',
    'bS1rL9vQd3WfN7jC', 'tF5yK2mPx6ZnG4hV', 'vH7wJ6cRb9LpQ1sM', 'hQ2dN4fMt8YxK5zP',
    'zG6pW1sVc3JnR8kB', 'xC9mT5hKf7QdM2yL', 'qJ3vB8nZy1WpF4gS', 'gR5kH7dLx9CtN6wV',
];

const DEFAULT_SERVICES = [
    'apex', 'pulse', 'solstice', 'quasar', 'horizon', 'primevids',
    'flowcast', 'asiacloud', 'citadel', 'hindicast', 'guru',
];

let sessionCookie = '';
let sessionFetchedAt = 0;
let sessionPromise = null;

let cachedServices = null;
let servicesFetchedAt = 0;

function generateRiveSecretKey(e) {
    let inputStr;
    if (e === undefined || e === null || (typeof e === 'number' && Number.isNaN(e))) {
        inputStr = RIVE_GLOBAL;
    } else {
        const s = typeof e === 'symbol' ? e.toString() : String(e);
        inputStr = s.length === 0 ? RIVE_GLOBAL : s;
    }

    const bytes = Buffer.from(inputStr, 'utf8');
    let hash = 2166136261;
    for (let i = 0; i < bytes.length; i++) {
        hash ^= bytes[i];
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    const idx = (hash >>> 0) % RIVE_KEYS.length;
    const day = Math.floor(Date.now() / 86400000);

    const derivedKey = crypto
        .createHmac('sha256', ROOT_KEY)
        .update(`rive-key-v2:${day}:${RIVE_KEYS[idx]}`)
        .digest();

    const mac = crypto
        .createHmac('sha256', derivedKey)
        .update(`${day}:${inputStr.length}:${inputStr}`)
        .digest()
        .subarray(0, 18);

    return mac.toString('base64url');
}

async function ensureSession(force = false) {
    if (!force && sessionCookie && Date.now() - sessionFetchedAt < 600000) {
        return sessionCookie;
    }
    if (sessionPromise) return sessionPromise;

    sessionPromise = (async () => {
        try {
            const res = await fetch(`${BASE_URL}/api/session`, {
                method: 'GET',
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                    Accept: '*/*',
                },
                signal: AbortSignal.timeout(5000),
            });
            const setCookies = typeof res.headers.getSetCookie === 'function'
                ? res.headers.getSetCookie()
                : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);

            const parsed = setCookies
                .map(c => c.split(';')[0].trim())
                .filter(Boolean)
                .join('; ');

            if (parsed) {
                sessionCookie = parsed;
                sessionFetchedAt = Date.now();
            }
        } catch { } finally {
            sessionPromise = null;
        }
        return sessionCookie;
    })();

    return sessionPromise;
}

function buildHeaders(referer) {
    const headers = {
        'User-Agent': USER_AGENT,
        Referer: referer,
        Origin: BASE_URL,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
    };
    if (sessionCookie) {
        headers.Cookie = sessionCookie;
    }
    return headers;
}

async function fetchRiveServices() {
    if (cachedServices && Date.now() - servicesFetchedAt < 600000) {
        return cachedServices;
    }

    await ensureSession();

    try {
        const secretKey = generateRiveSecretKey();
        const url = `${BASE_URL}/api/backendfetch?requestID=VideoProviderServices&secretKey=${encodeURIComponent(secretKey)}&proxyMode=undefined`;
        const res = await fetch(url, {
            headers: buildHeaders(`${BASE_URL}/`),
            signal: AbortSignal.timeout(6000),
        });

        if (!res.ok) return DEFAULT_SERVICES;
        const json = await res.json().catch(() => null);

        if (Array.isArray(json?.data) && json.data.length) {
            cachedServices = json.data;
            servicesFetchedAt = Date.now();
            return cachedServices;
        }
    } catch { }

    return DEFAULT_SERVICES;
}

async function fetchServiceStreams(service, isMovie, id, s, e, secretKey, referer) {
    try {
        const cb = (service === 'primevids' || service === 'citadel')
            ? `&cb=${Math.floor(Date.now() / 3e6)}`
            : '';

        const reqID = isMovie ? 'movieVideoProvider' : 'tvVideoProvider';
        const params = isMovie
            ? `requestID=${reqID}&id=${encodeURIComponent(id)}&service=${encodeURIComponent(service)}${cb}&secretKey=${encodeURIComponent(secretKey)}&proxyMode=undefined`
            : `requestID=${reqID}&id=${encodeURIComponent(id)}&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}&service=${encodeURIComponent(service)}${cb}&secretKey=${encodeURIComponent(secretKey)}&proxyMode=undefined`;

        const url = `${BASE_URL}/api/backendfetch?${params}`;
        const res = await fetch(url, {
            headers: buildHeaders(referer),
            signal: AbortSignal.timeout(8000),
        });

        if (res.status === 429) {
            return { rateLimited: true, streams: [] };
        }
        if (!res.ok) {
            return { rateLimited: false, streams: [] };
        }

        const data = await res.json().catch(() => null);
        if (!Array.isArray(data?.data?.sources)) {
            return { rateLimited: false, streams: [] };
        }

        const streams = [];
        for (const item of data.data.sources) {
            if (!item?.url) continue;

            const format = String(item.format || '').toLowerCase();
            const urlStr = String(item.url || '').toLowerCase();
            const isM3U8 = format === 'hls' || format === 'm3u8' || urlStr.includes('.m3u8') || urlStr.includes('.txt');

            streams.push({
                url: item.url,
                server: `Rive (${item.source || service})`,
                quality: String(item.quality || 'Auto'),
                type: isM3U8 ? 'hls' : 'mp4',
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: referer,
                    Origin: BASE_URL,
                },
            });
        }

        return { rateLimited: false, streams };
    } catch {
        return { rateLimited: false, streams: [] };
    }
}

export async function getStream(args) {
    const { id, s, e, server } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const isMovie = !isTv;

    const secretKey = generateRiveSecretKey(id);
    const referer = isMovie
        ? `${BASE_URL}/watch?type=movie&id=${id}`
        : `${BASE_URL}/watch?type=tv&id=${id}&season=${s}&episode=${e}`;

    await ensureSession();
    let services = await fetchRiveServices();

    if (server && server !== 'all') {
        const clean = server.toLowerCase().replace('rive (', '').replace(')', '').replace('rive', '').trim();
        const filtered = services.filter(srv => srv.toLowerCase().includes(clean));
        if (filtered.length) services = filtered;
    }

    const allUrls = [];
    const seen = new Set();
    let workingProviders = 0;

    for (const srv of services) {
        const { rateLimited, streams } = await fetchServiceStreams(srv, isMovie, id, s, e, secretKey, referer);

        if (streams.length > 0) {
            workingProviders++;
            for (const st of streams) {
                if (!seen.has(st.url)) {
                    seen.add(st.url);
                    allUrls.push(st);
                }
            }
            if (workingProviders >= 2 || (server && server !== 'all')) {
                break;
            }
        }

        if (rateLimited) {
            break;
        }

        await new Promise(r => setTimeout(r, 150));
    }

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}

export async function getSources() {
    const services = await fetchRiveServices();
    return services.map(s => `Rive (${s})`);
}