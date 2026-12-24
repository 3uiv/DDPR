import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const SITE_URL = 'https://radicalmovies.org';
const API_BASE = 'https://api.radicalmovies.org';
const CDN_BASE = 'https://cdn.radicalmovies.org';
const CATALOG_TTL_MS = 15 * 60 * 1000;

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    Origin: SITE_URL,
    Referer: `${SITE_URL}/`,
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${SITE_URL}/`,
    Origin: SITE_URL,
};

let cachedCatalog = null;
let catalogFetchedAt = 0;
let catalogPromise = null;

function extractCatalogItems(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.catalog)) return data.catalog;
    if (Array.isArray(data?.data)) return data.data;
    return [];
}

async function getCatalog() {
    if (cachedCatalog && Date.now() - catalogFetchedAt < CATALOG_TTL_MS) {
        return cachedCatalog;
    }
    if (catalogPromise) return catalogPromise;

    catalogPromise = (async () => {
        for (const url of [`${API_BASE}/api/catalog`, `${API_BASE}/api/catalog?rev=128`]) {
            try {
                const res = await fetch(url, {
                    headers: HEADERS,
                    signal: AbortSignal.timeout(15000),
                });
                if (!res.ok) continue;
                const data = await res.json().catch(() => null);
                const items = extractCatalogItems(data);
                if (items.length > 0) {
                    cachedCatalog = items;
                    catalogFetchedAt = Date.now();
                    return cachedCatalog;
                }
            } catch { }
        }
        return cachedCatalog || [];
    })();

    try {
        return await catalogPromise;
    } finally {
        catalogPromise = null;
    }
}

async function resolveStreamToken(jobId) {
    try {
        const res = await fetch(`${API_BASE}/api/stream-token`, {
            method: 'POST',
            headers: {
                ...HEADERS,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ jobId }),
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        return await res.json().catch(() => null);
    } catch {
        return null;
    }
}

function qualityWeight(q) {
    const s = String(q || '').toLowerCase();
    if (s.includes('2160') || s.includes('4k')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080')) return 1080;
    if (s.includes('720')) return 720;
    if (s.includes('480')) return 480;
    return parseInt(s, 10) || 0;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;

    try {
        const catalog = await getCatalog();
        if (!catalog.length) return null;

        const matches = catalog.filter(item => {
            if (!item?.id || String(item.tmdbId) !== String(id)) return false;
            if (isTv) {
                return item.type === 'tv' && Number(item.season) === Number(s) && Number(item.episode) === Number(e);
            }
            return item.type === 'movie';
        });

        if (!matches.length) return null;

        const responses = await Promise.allSettled(
            matches.map(async item => {
                const tokenData = await resolveStreamToken(item.id);
                return { item, tokenData };
            })
        );

        const allUrls = [];
        const seen = new Set();

        for (const res of responses) {
            if (res.status !== 'fulfilled' || !res.value?.tokenData?.url) continue;
            const { item, tokenData } = res.value;
            const rawUrl = String(tokenData.url).trim();
            const fullUrl = rawUrl.startsWith('http')
                ? rawUrl
                : `${CDN_BASE}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;

            if (!fullUrl.startsWith('http') || seen.has(fullUrl)) continue;
            seen.add(fullUrl);

            const quality = item.quality ? String(item.quality).trim() : 'Auto';
            const type = fullUrl.includes('.m3u8')
                ? 'hls'
                : fullUrl.includes('.mpd')
                    ? 'dash'
                    : 'mp4';

            allUrls.push({
                url: fullUrl,
                server: `RadicalMovies - ${quality}`,
                quality,
                type,
                headers: PLAYBACK_HEADERS,
            });
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => qualityWeight(b.quality) - qualityWeight(a.quality));

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}