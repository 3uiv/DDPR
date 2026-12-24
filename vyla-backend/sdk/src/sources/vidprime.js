import { USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://vidprime.top';
const DEFAULT_PLAYER_KEY = 'f3b72e73c80c9a996574379798703796a1936efa3516a7105cb0e43048b46b5a';

const SERVERS = [
    { key: 'h5kq', label: 'Titan' },
    { key: 'x9pv', label: 'Helix' },
    { key: 'p9fx', label: 'Prime' },
    { key: 'w7dn', label: 'Orion' },
    { key: 'b4tz', label: 'Nova' },
    { key: 'c7hw', label: 'Atlas' },
    { key: 'd2lx', label: 'Lyra' },
    { key: 'vjej', label: 'Zenith' },
];

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

let cachedPlayerKey = DEFAULT_PLAYER_KEY;
let keyFetchedAt = 0;

async function refreshPlayerKey() {
    if (Date.now() - keyFetchedAt < 300000) return cachedPlayerKey;
    try {
        const htmlRes = await fetch(`${BASE_URL}/`, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(6000),
        });
        if (!htmlRes.ok) return cachedPlayerKey;
        const html = await htmlRes.text();
        const mainMatch = html.match(/src=["'](\/assets\/main-[^"']+\.js)["']/i);
        if (!mainMatch?.[1]) return cachedPlayerKey;

        const jsRes = await fetch(`${BASE_URL}${mainMatch[1]}`, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(8000),
        });
        if (!jsRes.ok) return cachedPlayerKey;
        const js = await jsRes.text();

        const keyMatch =
            js.match(/[`"']([0-9a-f]{64})[`"']/i) ||
            js.match(/x-player-key["']?\s*:\s*([A-Za-z0-9_$]+)/i);
        if (keyMatch?.[1] && /^[0-9a-f]{64}$/i.test(keyMatch[1])) {
            cachedPlayerKey = keyMatch[1];
            keyFetchedAt = Date.now();
        }
    } catch { }
    return cachedPlayerKey;
}

function unwrapProxyUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
        const parsed = new URL(rawUrl, BASE_URL);
        if (parsed.pathname.includes('/proxy') && parsed.searchParams.has('url')) {
            const targetUrl = parsed.searchParams.get('url');
            if (!targetUrl || !targetUrl.startsWith('http')) return null;

            const headers = { 'User-Agent': USER_AGENT };
            const dataParam = parsed.searchParams.get('data');
            if (dataParam) {
                try {
                    const decoded = Buffer.from(dataParam, 'base64').toString('utf8');
                    for (const part of decoded.split('|')) {
                        const eq = part.indexOf('=');
                        if (eq > 0) {
                            const k = part.slice(0, eq).trim();
                            const v = part.slice(eq + 1).trim();
                            if (k && v) headers[k] = v;
                        }
                    }
                } catch { }
            }
            if (!headers.Referer) headers.Referer = `${BASE_URL}/`;
            if (!headers.Origin) headers.Origin = BASE_URL;
            return { url: targetUrl, headers };
        }

        if (!parsed.href.startsWith('http')) return null;
        return {
            url: parsed.href,
            headers: { ...PLAYBACK_HEADERS },
        };
    } catch {
        return null;
    }
}

function detectType(url) {
    if (url.includes('.mpd')) return 'dash';
    if (url.includes('.mp4')) return 'mp4';
    return 'hls';
}

function extractStreamsFromData(data, serverLabel, allUrls, seen) {
    if (!data?.result || !Array.isArray(data.sources)) return;

    for (const src of data.sources) {
        if (!src) continue;

        if (Array.isArray(src.qualities) && src.qualities.length > 0) {
            for (const q of src.qualities) {
                const unwrapped = unwrapProxyUrl(q?.url);
                if (!unwrapped || seen.has(unwrapped.url)) continue;
                seen.add(unwrapped.url);

                const height = q.height ? `${q.height}p` : 'Auto';
                allUrls.push({
                    url: unwrapped.url,
                    server: `VidPrime - ${serverLabel} (${height})`,
                    quality: height,
                    type: detectType(unwrapped.url),
                    headers: unwrapped.headers,
                });
            }
        }

        const unwrapped = unwrapProxyUrl(src.url);
        if (unwrapped && !seen.has(unwrapped.url)) {
            seen.add(unwrapped.url);

            allUrls.push({
                url: unwrapped.url,
                server: `VidPrime - ${serverLabel}`,
                quality: 'Auto',
                type: detectType(unwrapped.url),
                headers: unwrapped.headers,
            });
        }
    }
}

async function queryServer(srv, path, referer, playerKey) {
    try {
        const res = await fetch(`${BASE_URL}/api/vidora${path}?source=${encodeURIComponent(srv.key)}`, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: '*/*',
                Referer: referer,
                'x-player-key': playerKey,
            },
            signal: AbortSignal.timeout(10000),
        });
        if (res.status === 401 || res.status === 403) {
            return { srv, authError: true, data: null };
        }
        if (!res.ok) return { srv, data: null };
        const data = await res.json().catch(() => null);
        return { srv, data };
    } catch {
        return { srv, data: null };
    }
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiPath = isTv
        ? `/v1/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `/v1/movie/${encodeURIComponent(id)}`;
    const referer = isTv
        ? `${BASE_URL}/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/movie/${encodeURIComponent(id)}`;

    const allUrls = [];
    const seen = new Set();

    try {
        const results = await Promise.allSettled(
            SERVERS.map(srv => queryServer(srv, apiPath, referer, cachedPlayerKey))
        );

        const authFailedServers = [];

        for (const r of results) {
            if (r.status !== 'fulfilled' || !r.value) continue;
            if (r.value.authError) {
                authFailedServers.push(r.value.srv);
            } else if (r.value.data) {
                extractStreamsFromData(r.value.data, r.value.srv.label, allUrls, seen);
            }
        }

        if (authFailedServers.length && !allUrls.length) {
            const newKey = await refreshPlayerKey();
            if (newKey !== cachedPlayerKey) {
                const retryResults = await Promise.allSettled(
                    authFailedServers.map(srv => queryServer(srv, apiPath, referer, newKey))
                );
                for (const r of retryResults) {
                    if (r.status === 'fulfilled' && r.value?.data) {
                        extractStreamsFromData(r.value.data, r.value.srv.label, allUrls, seen);
                    }
                }
            }
        }

        if (!allUrls.length) return null;

        return {
            url: allUrls[0].url,
            headers: allUrls[0].headers,
            allUrls,
        };
    } catch {
        return null;
    }
}