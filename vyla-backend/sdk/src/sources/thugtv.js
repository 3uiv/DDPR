import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://thugtv.st';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-origin',
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function normalizeQuality(raw) {
    const s = String(raw || '').trim();
    if (/2160p?|4k/i.test(s)) return '2160p';
    if (/1440p?|2k/i.test(s)) return '1440p';
    if (/1080p?/i.test(s)) return '1080p';
    if (/720p?/i.test(s)) return '720p';
    if (/480p?/i.test(s)) return '480p';
    if (/360p?/i.test(s)) return '360p';
    return s || 'Auto';
}

function detectType(url, explicitType) {
    const t = String(explicitType || '').toLowerCase();
    if (t === 'dash' || t === 'mpd' || /\.mpd(\?|$)/i.test(url)) return 'dash';
    if (t === 'mp4' || /\.mp4(\?|$)/i.test(url)) return 'mp4';
    return 'hls';
}

async function fetchJson(url, timeout = 8000) {
    try {
        const res = await fetch(url, {
            headers: HEADERS,
            signal: AbortSignal.timeout(timeout),
        });
        if (!res.ok) return null;
        return await res.json().catch(() => null);
    } catch {
        return null;
    }
}

async function fetchText(url, timeout = 8000) {
    try {
        const res = await fetch(url, {
            headers: { ...HEADERS, Accept: '*/*' },
            signal: AbortSignal.timeout(timeout),
        });
        if (!res.ok) return null;
        return await res.text().catch(() => null);
    } catch {
        return null;
    }
}

async function resolveDirectPath(resolvePath) {
    if (!resolvePath || typeof resolvePath !== 'string') return null;
    const url = `${BASE_URL}/api${resolvePath.startsWith('/') ? '' : '/'}${resolvePath}`;
    return fetchJson(url, 6000);
}

async function discoverEdgeResolvers() {
    const resolvers = new Set();

    const html = await fetchText(`${BASE_URL}/`, 8000);
    if (!html) return resolvers;

    const scriptUrls = new Set();
    const scriptRe = /<script[^>]+src=["']([^"']+)["']/gi;
    let m;
    while ((m = scriptRe.exec(html))) {
        try {
            scriptUrls.add(new URL(m[1], BASE_URL).href);
        } catch { }
    }

    const linkRe = /<link[^>]+href=["']([^"']+\.js)["']/gi;
    while ((m = linkRe.exec(html))) {
        try {
            scriptUrls.add(new URL(m[1], BASE_URL).href);
        } catch { }
    }

    const bundles = await Promise.allSettled(
        Array.from(scriptUrls).map(url => fetchText(url, 10000))
    );

    const directRe = /\/stream\/direct\/([a-z0-9][a-z0-9_-]*)\//gi;
    for (const b of bundles) {
        if (b.status !== 'fulfilled' || !b.value) continue;
        let dm;
        while ((dm = directRe.exec(b.value))) {
            resolvers.add(dm[1]);
        }
        const tplRe = /\/stream\/direct\/\$\{[^}]+\}\/([a-z0-9][a-z0-9_-]*)\//gi;
        while ((dm = tplRe.exec(b.value))) {
            resolvers.add(dm[1]);
        }
    }

    return resolvers;
}

export async function getStream(args) {
    const { id, s, e, imdb, tmdbId } = args || {};
    if (!id && !tmdbId) return null;

    const mediaId = tmdbId || id;
    const isTv = s != null && e != null;
    const mediaPath = isTv
        ? `tv/${encodeURIComponent(mediaId)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `movie/${encodeURIComponent(mediaId)}`;

    const catalogUrl = `${BASE_URL}/api/stream/${mediaPath}${imdb ? `?imdb=${encodeURIComponent(imdb)}` : ''}`;

    try {
        const [catalogData, discoveredResolvers] = await Promise.all([
            fetchJson(catalogUrl, 10000),
            discoverEdgeResolvers().catch(() => new Set()),
        ]);

        const sources = Array.isArray(catalogData?.sources) ? catalogData.sources : [];

        const edgeResolvers = new Set(discoveredResolvers);
        const pendingResolves = [];

        for (const src of sources) {
            if (!src || src.type === 'embed') continue;
            const serverName = src.name || src.label || 'Direct';

            if (Array.isArray(src.qualityVariants) && src.qualityVariants.length > 0) {
            } else if (src.url && src.url.startsWith('http')) {
            } else if (!src.url && src.resolvePath) {
                const rm = String(src.resolvePath).match(/\/stream\/direct\/([^/]+)\//);
                if (rm) edgeResolvers.add(rm[1]);
                pendingResolves.push({
                    serverName,
                    resolvePath: src.resolvePath,
                    fallbackQuality: src.quality,
                    fallbackType: src.type,
                });
            }
        }

        const edgePromises = Array.from(edgeResolvers).map(async resolver => {
            const edgeUrl = `${BASE_URL}/api/stream/direct/${resolver}/${mediaPath}`;
            const data = await fetchJson(edgeUrl, 24000);
            return { resolver, data };
        });

        const pendingPromise = pendingResolves.length > 0
            ? Promise.allSettled(
                pendingResolves.map(async item => {
                    const rData = await resolveDirectPath(item.resolvePath);
                    return { item, rData };
                })
            )
            : Promise.resolve([]);

        const [edgeResults, pendingResults] = await Promise.all([
            Promise.allSettled(edgePromises),
            pendingPromise,
        ]);

        const allUrls = [];
        const seen = new Set();

        const addUrl = (url, name, quality, explicitType) => {
            if (!url || typeof url !== 'string' || !url.startsWith('http') || seen.has(url)) return;
            seen.add(url);
            const q = normalizeQuality(quality);
            allUrls.push({
                url,
                server: `ThugTV - ${name || 'Direct'} (${q})`,
                quality: q,
                type: detectType(url, explicitType),
                headers: PLAYBACK_HEADERS,
            });
        };

        const addSource = (src, fallbackName, fallbackQuality, fallbackType) => {
            if (!src) return;
            const sName = src.name || src.label || fallbackName || 'Direct';
            if (Array.isArray(src.qualityVariants) && src.qualityVariants.length > 0) {
                for (const qv of src.qualityVariants) {
                    addUrl(qv?.url, sName, qv?.label || src.quality || fallbackQuality, src.type || fallbackType);
                }
            }
            addUrl(src.url, sName, src.quality || fallbackQuality, src.type || fallbackType);
        };

        for (const r of edgeResults) {
            if (r.status !== 'fulfilled' || !r.value?.data) continue;
            const { data } = r.value;
            if (data.status === 'unavailable' || !data.source) continue;
            addSource(data.source, 'Edge', null, null);
        }

        for (const src of sources) {
            if (!src || src.type === 'embed') continue;
            if (Array.isArray(src.qualityVariants) && src.qualityVariants.length > 0) {
                addSource(src, src.name || 'Direct', src.quality, src.type);
            } else if (src.url && src.url.startsWith('http')) {
                addSource(src, src.name || 'Direct', src.quality, src.type);
            }
        }

        for (const r of pendingResults) {
            if (r.status !== 'fulfilled' || !r.value?.rData) continue;
            const { item, rData } = r.value;
            if (rData.status === 'unavailable') continue;
            const rSource = rData.source || rData;
            if (!rSource) continue;
            addSource(rSource, item.serverName, item.fallbackQuality, item.fallbackType);
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}