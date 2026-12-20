import { cleanTitle, formatStreamResult, getTmdbMetadata, resolveImdbId, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://movies.banime.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const MOVIE_PROVIDERS = [
    { key: 'moviebox', label: 'MovieBox' },
    { key: 'purstream', label: 'Prism' },
    { key: 'movenerds', label: 'Harbor' },
    { key: 'vidbolt', label: 'Lumen' },
    { key: 'fourmovies', label: 'Cobalt' },
    { key: 'vidapi', label: 'Vapor' },
    { key: 'vidzee', label: 'Orbit' },
];

const TV_PROVIDERS = [
    { key: 'moviebox', label: 'MovieBox' },
    { key: 'vidzee', label: 'Orbit' },
];

let cookieJar = '';
let isCinemeta = true;
let sessionChecked = false;
let sessionPromise = null;

function captureCookies(res) {
    try {
        const setCookie = typeof res.headers.getSetCookie === 'function'
            ? res.headers.getSetCookie()
            : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
        if (!setCookie.length) return;
        const map = new Map();
        if (cookieJar) {
            for (const pair of cookieJar.split(';')) {
                const idx = pair.indexOf('=');
                if (idx > 0) map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
            }
        }
        for (const c of setCookie) {
            const first = c.split(';')[0].trim();
            const idx = first.indexOf('=');
            if (idx > 0) map.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
        }
        cookieJar = Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    } catch { }
}

async function ensureSession() {
    if (sessionChecked) return;
    if (sessionPromise) return sessionPromise;
    sessionPromise = (async () => {
        try {
            const res = await fetch(`${BASE_URL}/`, {
                headers: {
                    'User-Agent': UA,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                signal: AbortSignal.timeout(8000),
            });
            captureCookies(res);
            if (res.ok) {
                const html = await res.text();
                isCinemeta = /<meta[^>]+name=["']catalogue-provider["'][^>]+content=["']cinemeta["']/i.test(html)
                    || /<meta[^>]+content=["']cinemeta["'][^>]+name=["']catalogue-provider["']/i.test(html);
            }
            sessionChecked = true;
        } catch { } finally {
            sessionPromise = null;
        }
    })();
    return sessionPromise;
}

async function apiGet(path, timeoutMs = 15000) {
    await ensureSession();
    const headers = {
        'User-Agent': UA,
        Accept: 'application/json',
        Referer: `${BASE_URL}/`,
        ...(cookieJar ? { Cookie: cookieJar } : {}),
    };
    const res = await fetch(`${BASE_URL}${path}`, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
    });
    captureCookies(res);
    if (!res.ok) return null;
    return await res.json().catch(() => null);
}

function pickBestMatch(items, titles, year, isTv) {
    if (!Array.isArray(items) || !items.length) return null;
    const expectedType = isTv ? 2 : 1;
    const typed = items.filter(item => item?.slug && (item.subject_type == null || Number(item.subject_type) === expectedType));
    const pool = typed.length ? typed : items.filter(item => item?.slug);
    if (!pool.length) return null;

    const cleanTargets = titles.map(t => cleanTitle(t)).filter(Boolean);
    let best = null;
    let bestScore = -1;

    for (const item of pool) {
        const itemClean = cleanTitle(String(item.name || item.title || '').replace(/\s*\[English\]$/i, ''));
        if (!itemClean) continue;

        let score = 0;
        for (const target of cleanTargets) {
            if (itemClean === target) {
                score = Math.max(score, 10);
            } else if (itemClean.includes(target) || target.includes(itemClean)) {
                score = Math.max(score, 5);
            }
        }

        if (score > 0 && year) {
            const itemYear = String(item.year || item.release_date || '').slice(0, 4);
            if (itemYear === String(year)) score += 5;
        }

        if (score > bestScore) {
            bestScore = score;
            best = item;
        }
    }

    return best || pool[0];
}

function resolutionRank(res) {
    const match = String(res || '').match(/(\d{3,4})/);
    return match ? Number(match[1]) : 0;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        await ensureSession();

        let sid = '';
        let slug = '';

        if (isCinemeta) {
            const imdbId = await resolveImdbId(id, isTv, apiKey);
            if (imdbId && /^tt\d+$/i.test(imdbId)) {
                sid = imdbId.replace(/^tt/i, '');
                slug = isTv ? `cm-series-${imdbId}` : `cm-movie-${imdbId}`;
            }
        }

        if (!sid || !slug) {
            const meta = await getTmdbMetadata(id, isTv, apiKey);
            const titles = meta?.titles?.length ? meta.titles : [String(id)];
            const query = titles[0];

            let searchRes = await apiGet(
                isTv
                    ? `/api/shows?q=${encodeURIComponent(query)}&page=1`
                    : `/api/search?q=${encodeURIComponent(query)}&page=1`
            );

            if ((!searchRes?.items || !searchRes.items.length) && isTv) {
                searchRes = await apiGet(`/api/search?q=${encodeURIComponent(query)}&page=1`);
            }

            const match = pickBestMatch(searchRes?.items, titles, meta?.year, isTv);
            if (!match?.slug) return null;

            const detailRes = await apiGet(`/api/detail?slug=${encodeURIComponent(match.slug)}`);
            const subject = detailRes?.data?.subject;
            sid = String(subject?.subjectId || match.subjectId || match.id || '');
            slug = subject?.detailPath || match.slug;
        }

        if (!sid || !slug) return null;

        const se = isTv ? (Number(s) || 1) : 0;
        const ep = isTv ? (Number(e) || 1) : 0;
        const basePath = `/api/stream?sid=${encodeURIComponent(sid)}&slug=${encodeURIComponent(slug)}&se=${se}&ep=${ep}`;
        const providers = isTv ? TV_PROVIDERS : MOVIE_PROVIDERS;

        const responses = await Promise.allSettled(
            providers.map(async prov => {
                const path = prov.key === 'moviebox'
                    ? basePath
                    : `${basePath}&provider=${encodeURIComponent(prov.key)}`;
                const data = await apiGet(path, 20000);
                return { provider: prov.label, data };
            })
        );

        const rawSources = [];

        for (const res of responses) {
            if (res.status !== 'fulfilled' || !res.value?.data) continue;
            const { provider, data } = res.value;
            if (data.unavailable) continue;

            const combined = [
                ...(Array.isArray(data.sources) ? data.sources : []),
                ...(Array.isArray(data.hls) ? data.hls.map(h => (typeof h === 'string' ? { url: h, format: 'HLS' } : h)) : []),
            ];

            for (const src of combined) {
                if (!src?.url || typeof src.url !== 'string') continue;
                const fullUrl = src.url.startsWith('http')
                    ? src.url
                    : src.url.startsWith('/')
                        ? `${BASE_URL}${src.url}`
                        : null;
                if (!fullUrl) continue;
                rawSources.push({
                    ...src,
                    url: fullUrl,
                    _provider: src.sourceLabel || data.label || provider,
                });
            }
        }

        if (!rawSources.length) return null;

        rawSources.sort((a, b) => resolutionRank(b.resolution || b.quality) - resolutionRank(a.resolution || a.quality));

        const playbackHeaders = {
            'User-Agent': UA,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
            ...(cookieJar ? { Cookie: cookieJar } : {}),
        };

        const allUrls = [];
        const seen = new Set();

        for (const src of rawSources) {
            if (seen.has(src.url)) continue;
            seen.add(src.url);

            const quality = src.resolution || src.quality || 'Auto';
            const fmt = String(src.format || '').toLowerCase();
            const type = fmt.includes('hls') || fmt.includes('m3u8') || src.url.includes('.m3u8')
                ? 'hls'
                : src.url.includes('.mpd')
                    ? 'dash'
                    : 'mp4';

            allUrls.push({
                url: src.url,
                server: `bMovies - ${src._provider} (${quality})`,
                quality,
                type,
                headers: playbackHeaders,
            });
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}