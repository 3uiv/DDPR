import crypto from 'node:crypto';

export const UA_LIST = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:124.0) Gecko/20100101 Firefox/124.0',
];

export const getUA = () => UA_LIST[Math.floor(Math.random() * UA_LIST.length)];
export const USER_AGENT = UA_LIST[0];

const DEFAULT_TMDB_KEY = '3f6703f3e2a0b2b40fe4fbb3e1546244';

let sharedDcKey = null;

const tmdbInfoCache = new Map();
const anilistCache = new Map();
const tmdbValidationCache = new Map();
const tmdbMetaCache = new Map();

function pruneCache(cache) {
    const now = Date.now();
    for (const [k, v] of cache) {
        if (now - v.ts >= v.ttl) cache.delete(k);
    }
    if (cache.size > 3000) {
        const overflow = cache.size - 3000;
        const it = cache.keys();
        for (let i = 0; i < overflow; i++) cache.delete(it.next().value);
    }
}

setInterval(() => {
    pruneCache(tmdbValidationCache);
    pruneCache(tmdbInfoCache);
    pruneCache(anilistCache);
    pruneCache(tmdbMetaCache);
}, 60000).unref();

function cacheGet(cache, key) {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.ts >= entry.ttl) {
        cache.delete(key);
        return undefined;
    }
    return entry.val;
}

function cacheSet(cache, key, val, ttl) {
    cache.set(key, { val, ts: Date.now(), ttl });
}

export function resolveTmdbKey(args = {}, sdk = null) {
    return (
        args?.tmdbApiKey ||
        args?.sdk?.tmdbApiKey ||
        sdk?.tmdbApiKey ||
        DEFAULT_TMDB_KEY
    );
}

export function slugify(text) {
    if (!text) return '';
    return String(text)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
}

export function cleanTitle(text) {
    if (!text) return '';
    return String(text)
        .toLowerCase()
        .replace(/\(\d{4}\)/g, '')
        .replace(/[^a-z0-9]/g, '')
        .trim();
}

export function formatBytes(bytes, decimals = 2) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
    return `${(bytes / Math.pow(k, i)).toFixed(decimals)} ${sizes[i]}`;
}

export function getRandomHex(size = 32) {
    return crypto.randomBytes(size).toString('hex');
}

export async function fetchJson(url, options = {}) {
    const res = await fetch(url, options);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

export async function fetchText(url, options = {}) {
    const res = await fetch(url, options);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
}

export function decryptPartner(responseText, keyEnv) {
    try {
        const sep = responseText.indexOf(':');
        if (sep === -1) return null;
        const iv = Buffer.from(responseText.slice(0, sep), 'base64');
        const encrypted = responseText.slice(sep + 1);
        if (!sharedDcKey) sharedDcKey = crypto.createHash('sha256').update(keyEnv || '').digest();
        const decipher = crypto.createDecipheriv('aes-256-cbc', sharedDcKey, iv);
        return JSON.parse(decipher.update(encrypted, 'base64', 'utf8') + decipher.final('utf8'));
    } catch {
        return null;
    }
}

export async function getTmdbMetadata(id, isTv, apiKey = null) {
    const key = apiKey || DEFAULT_TMDB_KEY;
    const type = isTv ? 'tv' : 'movie';
    const cacheKey = `${id}-${type}-${key}`;
    const cached = cacheGet(tmdbMetaCache, cacheKey);
    if (cached !== undefined) return cached;

    const fallback = {
        title: '',
        originalTitle: '',
        titles: [],
        year: null,
        releaseDate: '',
        imdbId: null,
        isAnime: false,
        runtime: 0,
        seasons: [],
    };

    try {
        const url = `https://api.themoviedb.org/3/${type}/${id}?api_key=${key}&append_to_response=external_ids,alternative_titles`;
        const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) {
            cacheSet(tmdbMetaCache, cacheKey, fallback, 60000);
            return fallback;
        }

        const data = await res.json();
        const title = data.name || data.title || '';
        const originalTitle = data.original_name || data.original_title || '';
        const releaseDate = data.first_air_date || data.release_date || '';
        const year = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) : null;
        const imdbId = data.imdb_id || data.external_ids?.imdb_id || null;
        const runtime = isTv ? (data.episode_run_time?.[0] || 24) : (data.runtime || 90);

        const titles = [];
        if (title) titles.push(title);
        if (originalTitle && !titles.includes(originalTitle)) titles.push(originalTitle);

        const alts = data.alternative_titles?.titles || data.alternative_titles?.results || [];
        for (const alt of alts) {
            const altTitle = alt.title || alt.name;
            if (altTitle && !titles.includes(altTitle)) titles.push(altTitle);
        }

        const genres = data.genres || [];
        const isAnime = genres.some(g => g.id === 16) && ((data.origin_country || []).includes('JP') || data.original_language === 'ja');

        const result = {
            title,
            originalTitle,
            titles,
            year,
            releaseDate,
            imdbId,
            isAnime,
            runtime,
            seasons: Array.isArray(data.seasons) ? data.seasons : [],
        };

        cacheSet(tmdbMetaCache, cacheKey, result, 600000);
        return result;
    } catch {
        cacheSet(tmdbMetaCache, cacheKey, fallback, 60000);
        return fallback;
    }
}

export async function fetchCloudflare(sdk, url, options = {}) {
    const flareSolverrUrl = sdk?.flareSolverrUrl || null;
    if (!flareSolverrUrl) return null;

    try {
        const body = {
            cmd: 'request.' + ((options.method || 'get').toLowerCase()),
            url,
            maxTimeout: 10000,
            headers: {
                'User-Agent': getUA(),
                ...(options.headers || {}),
            },
            ...(options.body ? { postData: options.body } : {}),
            ...(options.cookies ? { cookies: options.cookies } : {}),
        };
        const res = await fetch(`${flareSolverrUrl}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
        });
        const data = await res.json();
        return {
            ...data,
            response: data.solution.response || data.response || null,
        };
    } catch {
        return null;
    }
}

export async function resolveImdbId(id, isTv, tmdbApiKey = null) {
    if (typeof id === 'string' && id.startsWith('tt')) return id;
    const meta = await getTmdbMetadata(id, isTv, tmdbApiKey);
    return meta?.imdbId || `tt${id}`;
}

export async function getTmdbInfo(arg1, arg2, arg3, arg4) {
    let apiKey = null;
    let id = null;
    let type = null;
    let season = null;

    if (arg1 === 'movie' || arg1 === 'tv') {
        type = arg1;
        id = arg2;
        season = arg3;
        apiKey = arg4 || DEFAULT_TMDB_KEY;
    } else if (arg2 === 'movie' || arg2 === 'tv') {
        if (typeof arg1 === 'string' && arg1.length > 20 && !/^\d+$/.test(arg1)) {
            apiKey = arg1;
            id = arg3;
            type = arg2;
            season = arg4;
        } else {
            id = arg1;
            type = arg2;
            season = arg3;
            apiKey = arg4 || DEFAULT_TMDB_KEY;
        }
    } else if (arg3 === 'movie' || arg3 === 'tv') {
        apiKey = arg1;
        id = arg2;
        type = arg3;
        season = arg4;
    } else {
        id = arg1;
        type = arg2 || 'movie';
        season = arg3;
        apiKey = arg4 || DEFAULT_TMDB_KEY;
    }

    if (!apiKey) apiKey = DEFAULT_TMDB_KEY;

    const isTv = type === 'tv';
    const key = `${id}-${type}-${season || ''}-${apiKey}`;
    const cached = cacheGet(tmdbInfoCache, key);
    if (cached !== undefined) return cached;

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        let seasonTitle = null;

        if (season && isTv) {
            try {
                const seasonRes = await fetch(`https://api.themoviedb.org/3/tv/${id}/season/${season}?api_key=${apiKey}`, { signal: AbortSignal.timeout(5000) });
                if (seasonRes.ok) {
                    const seasonData = await seasonRes.json();
                    if (seasonData?.name) seasonTitle = seasonData.name;
                }
            } catch { }
        }

        const titles = seasonTitle ? [seasonTitle, ...meta.titles] : meta.titles;
        const result = {
            name: meta.title,
            title: meta.title,
            isAnime: meta.isAnime,
            titles: [...new Set(titles.filter(Boolean))],
            year: meta.year,
            release_date: meta.releaseDate,
            first_air_date: meta.releaseDate,
            imdbId: meta.imdbId,
            imdb_id: meta.imdbId,
            external_ids: { imdb_id: meta.imdbId },
            seasons: meta.seasons,
            runtime: meta.runtime,
        };

        cacheSet(tmdbInfoCache, key, result, 600000);
        return result;
    } catch {
        const fallback = {
            name: '',
            title: '',
            isAnime: false,
            titles: [],
            year: null,
            release_date: '',
            first_air_date: '',
            imdbId: null,
            imdb_id: null,
            external_ids: { imdb_id: null },
            seasons: [],
            runtime: 0,
        };
        return fallback;
    }
}

export async function validateTmdbId(tmdbApiKey, tmdbId, mediaType = 'movie') {
    let apiKey = tmdbApiKey;
    let id = tmdbId;
    let type = mediaType;

    if (id === 'movie' || id === 'tv' || !id) {
        if (apiKey && apiKey !== 'movie' && apiKey !== 'tv') {
            type = id || 'movie';
            id = apiKey;
            apiKey = DEFAULT_TMDB_KEY;
        }
    }
    if (!apiKey) apiKey = DEFAULT_TMDB_KEY;

    const key = `${id}-${type}`;
    const cached = cacheGet(tmdbValidationCache, key);
    if (cached !== undefined) return cached;

    try {
        const res = await fetch(`https://api.themoviedb.org/3/${type}/${id}?api_key=${apiKey}`, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
            const data = await res.json();
            const isValid = Boolean(data?.id && (data?.title || data?.name));
            const result = { valid: isValid, error: isValid ? null : 'Invalid TMDB ID' };
            cacheSet(tmdbValidationCache, key, result, 300000);
            return result;
        }
        const result = { valid: false, error: `TMDB API error: ${res.status}` };
        cacheSet(tmdbValidationCache, key, result, 60000);
        return result;
    } catch (error) {
        const result = { valid: false, error: `Failed to validate TMDB ID: ${error.message}` };
        cacheSet(tmdbValidationCache, key, result, 60000);
        return result;
    }
}

export async function imdbToTmdb(tmdbApiKey, imdbId, mediaType = 'movie') {
    let apiKey = tmdbApiKey;
    let id = imdbId;
    let type = mediaType;

    if (id === 'movie' || id === 'tv') {
        type = id;
        id = apiKey;
        apiKey = DEFAULT_TMDB_KEY;
    }
    if (!apiKey) apiKey = DEFAULT_TMDB_KEY;

    const key = `imdb-${id}`;
    const cached = cacheGet(tmdbInfoCache, key);
    if (cached !== undefined) return cached;

    try {
        const data = await fetchJson(`https://api.themoviedb.org/3/find/${id}?api_key=${apiKey}&external_source=imdb_id`, { signal: AbortSignal.timeout(5000) });
        let result = null;
        if (type === 'movie' && data.movie_results?.length) result = data.movie_results[0].id;
        else if (type === 'tv' && data.tv_results?.length) result = data.tv_results[0].id;
        if (result) cacheSet(tmdbInfoCache, key, result, 600000);
        return result;
    } catch {
        return null;
    }
}

export async function tmdbToAnilist(tmdbId, mediaType, season, titles = [], year = null) {
    const key = `${tmdbId}-${mediaType}-${season || ''}`;
    const cached = cacheGet(anilistCache, key);
    if (cached !== undefined) return cached;

    try {
        const res = await fetch(`https://api.ani.zip/mappings?tmdb_id=${tmdbId}&type=${mediaType}&season=${season || 1}`, { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
            const data = await res.json();
            const id = data?.mappings?.[0]?.anilist_id;
            if (id) {
                cacheSet(anilistCache, key, id, 600000);
                return id;
            }
        }
    } catch { }

    if (!titles.length) return null;

    const query = `query ($s: String) { Page(page:1,perPage:10) { media(search:$s,type:ANIME) { id title { romaji english native } startDate { year } format } } }`;
    let bestId = null;
    let bestScore = -1;

    for (const searchTitle of titles) {
        try {
            const res = await fetch('https://graphql.anilist.co', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ query, variables: { s: searchTitle } }),
                signal: AbortSignal.timeout(6000)
            });
            if (!res.ok) continue;

            const resJson = await res.json();
            for (const entry of resJson?.data?.Page?.media || []) {
                const entryTitles = [entry.title?.romaji, entry.title?.english, entry.title?.native].filter(Boolean).map(t => t.toLowerCase());
                const sl = searchTitle.toLowerCase();
                let score = 0;

                if (entryTitles.some(t => t === sl)) score += 5;
                else if (entryTitles.some(t => t.includes(sl) || sl.includes(t))) score += 3;
                else if (entryTitles.some(t => {
                    const w = sl.split(/\s+/).filter(x => x.length > 3);
                    return w.length > 0 && w.every(x => t.includes(x));
                })) score += 2;
                else continue;

                if (year && entry.startDate?.year) {
                    const diff = Math.abs(entry.startDate.year - year);
                    if (diff === 0) score += 3;
                    else if (diff === 1) score += 1;
                    else if (diff > 2) score -= 3;
                }

                if (mediaType === 'tv' && ['TV', 'TV_SHORT', 'ONA', 'OVA'].includes(entry.format)) score += 1;
                if (mediaType === 'movie' && entry.format === 'MOVIE') score += 1;

                if (score > bestScore) {
                    bestScore = score;
                    bestId = entry.id;
                }
            }
            if (bestScore >= 8) break;
        } catch { }
    }

    if (bestId) cacheSet(anilistCache, key, bestId, 600000);
    return bestId;
}

export async function createStreamArgs(source, sdk, id, s, e, clientIP = null) {
    const audio = /dub$/.test(source.key) ? 'dub' : 'sub';
    return {
        id,
        s,
        e,
        clientIP,
        absoluteBase: '/',
        audio,
        sdk,
        config: source,
        tmdbApiKey: resolveTmdbKey(null, sdk),
    };
}

export function formatStreamResult(streams, defaultHeaders = {}, extra = {}) {
    if (!streams) return null;
    const list = Array.isArray(streams) ? streams.filter(Boolean) : [streams];
    if (!list.length) return null;

    const allUrls = list.map(item => {
        const itemUrl = item.url || item.file || item.stream || item.src;
        if (!itemUrl) return null;
        return {
            url: itemUrl,
            server: item.server || item.label || item.name || 'Server',
            quality: item.quality || 'Auto',
            type: item.type || (itemUrl.includes('.m3u8') ? 'hls' : (itemUrl.includes('.mpd') ? 'dash' : 'mp4')),
            headers: item.headers || defaultHeaders,
            ...(item.subtitles ? { subtitles: item.subtitles } : {}),
            ...(item.skipProxy !== undefined ? { skipProxy: item.skipProxy } : {}),
            ...(item.audio ? { audio: item.audio } : {}),
            ...(item.label ? { label: item.label } : {}),
        };
    }).filter(Boolean);

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        server: allUrls[0].server,
        quality: allUrls[0].quality,
        type: allUrls[0].type,
        allUrls,
        ...extra,
    };
}

export function normText(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function decodeHtml(s) {
    return String(s || '')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#8211;|&ndash;/gi, '–')
        .replace(/&#8212;|&mdash;/gi, '—')
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
}

export function stripTags(s) {
    return decodeHtml(String(s || '').replace(/<[^>]+>/g, ' '));
}

export async function fetchPage(url, options = {}, timeout = 20000) {
    try {
        const res = await fetch(url, {
            ...options,
            headers: { 'User-Agent': getUA(), ...(options.headers || {}) },
            signal: options.signal || AbortSignal.timeout(timeout),
        });
        const text = await res.text();
        return { ok: res.ok, status: res.status, url: res.url || url, headers: res.headers, text };
    } catch {
        return null;
    }
}

export function extractAnchors(html, baseUrl = '') {
    if (!html) return [];
    const out = [];
    const re = /<a\b([^>]*?)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        let href = decodeHtml((m[2] ?? m[3] ?? m[4] ?? '').trim());
        if (!href) continue;
        if (baseUrl) {
            try {
                href = new URL(href, baseUrl).href;
            } catch {
                continue;
            }
        }
        const attrs = `${m[1] || ''} ${m[5] || ''}`;
        const text = stripTags(m[6] || '').replace(/\s+/g, ' ').trim();
        const titleMatch = attrs.match(/\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const classMatch = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        out.push({
            href,
            text,
            title: titleMatch ? decodeHtml(titleMatch[1] ?? titleMatch[2] ?? '') : '',
            className: classMatch ? (classMatch[1] ?? classMatch[2] ?? '') : '',
            attrs,
            index: m.index,
        });
    }
    return out;
}

const TAG_PATTERNS = [
    [/\b(2160p+|4k|uhd)\b|\b\d{3,4}\s*[x×]\s*2160\b/i, '2160p'],
    [/\b1080p+\b|\b\d{3,4}\s*[x×]\s*1080\b/i, '1080p'],
    [/\b720p+\b|\b720\s*hc\b|\b720hc\b|\b\d{3,4}\s*[x×]\s*720\b/i, '720p'],
    [/\b540p+\b|\b\d{3,4}\s*[x×]\s*540\b/i, '540p'],
    [/\b480p+\b|\b480\s*hc\b|\b\d{3,4}\s*[x×]\s*480\b/i, '480p'],
    [/\b400p+\b|\b\d{3,4}\s*[x×]\s*400\b/i, '400p'],
    [/\b360p+\b|\b\d{3,4}\s*[x×]\s*360\b/i, '360p'],
    [/\bremux\b/i, 'REMUX'],
    [/\bbluray|blu[-\s]?ray|bdrip|brrip\b/i, 'BluRay'],
    [/\bweb[-\s]?dl\b/i, 'WEB-DL'],
    [/\bwebrip\b/i, 'WEBRip'],
    [/\bhdtv\b/i, 'HDTV'],
    [/\bhdrip\b/i, 'HDRip'],
    [/\b(x265|h\.?265|hevc)\b/i, 'x265'],
    [/\b(x264|h\.?264|avc)\b/i, 'x264'],
    [/\b10\s*-?\s*bit\b/i, '10bit'],
    [/\bhdr10?\+?\b/i, 'HDR'],
    [/\bdolby\.?\s*vision|\bdv\b/i, 'DV'],
    [/\batmos\b/i, 'Atmos'],
    [/\bddp?5\.?1|truehd|dts\b/i, '5.1'],
    [/\bdual(?:[_\s-]*audio)?\b/i, 'Dual'],
    [/\bmulti(?:[_\s-]*audio)?\b/i, 'Multi'],
    [/\bhindi\b/i, 'Hindi'],
    [/\benglish\b/i, 'English'],
    [/\bindonesian\b|\bsubtitle\s+indonesia\b|\bsub(?:title)?\s*indo(?:nesia)?\b/i, 'Indonesian'],
];

export function extractTags(...parts) {
    const blob = parts.filter(Boolean).join(' ');
    if (!blob.trim()) return [];
    const tags = [];
    const seen = new Set();
    const quals = [];
    for (const [pat, tag] of TAG_PATTERNS) {
        if (seen.has(tag) || !pat.test(blob)) continue;
        seen.add(tag);
        if (/^(2160p|1080p|720p|540p|480p|400p|360p)$/.test(tag)) quals.push(tag);
        else tags.push(tag);
    }
    const sizeMatches = blob.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(KB|MB|GB|TB|KiB|MiB|GiB|TiB)\b/gi);
    for (const m of sizeMatches) {
        let num = m[1].replace(',', '.');
        if (num.includes('.')) num = num.replace(/0+$/, '').replace(/\.$/, '');
        const t = `${num}${m[2].toUpperCase().replace('IB', 'B')}`;
        if (!seen.has(t)) {
            seen.add(t);
            tags.push(t);
        }
    }
    if (quals.length === 1) tags.unshift(quals[0]);
    return tags;
}

export async function resolveContentMeta(args = {}) {
    const { id, s, e, sdk, tmdbApiKey } = args;
    if (id == null) return null;
    const isTv = s != null;
    const key = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, key);
    if (!meta?.title) return null;
    return {
        title: meta.title,
        titles: meta.titles || [meta.title],
        year: meta.year || null,
        imdbId: meta.imdbId || null,
        tmdbId: id,
        isTv,
        s: s != null ? Number(s) : null,
        e: e != null ? Number(e) : null,
    };
}

export async function resolveIntermediateLinks(items, limit = 12) {
    const GOOGLE = /https:\/\/video-downloads\.googleusercontent\.com\/[^\s"'<>]+/;
    const GOFILE = /https:\/\/gofile\.io\/d\/[A-Za-z0-9]+/g;
    const PIXEL = /https?:\/\/pixeldrain\.(?:net|com|dev)\/u\/[A-Za-z0-9]+/g;
    const GAMER = /https?:\/\/gamerxyt\.com\/hubcloud\.php\?[^\s"'<>]+/;
    const FASTD = /https?:\/\/fastdl\.zip\/embed\?download=[A-Za-z0-9]+/;
    const GOFLIX = /https?:\/\/goflix\.[a-z]+\/[^\s"'<>]+/g;
    const VIKING_F = /https?:\/\/(?:[\w-]+\.)?vikingfile\.com\/f\/[A-Za-z0-9]+/g;
    const KMHD_HOST = /(acefile\.|anidrive|topddl|drive\.google|gdflix|filepress|gofile|hubdrive|hubcloud|pixeldrain|katdrive)/i;
    const UNWRAP = /nexdrive|gdflix|gdlink|hubcloud|vikingfile\.com\/f\/|kmhd\.eu|fastdl\.zip\/embed/i;

    const closer = async url => {
        const low = (url || '').toLowerCase();
        if (low.includes('fastdl.zip/embed')) {
            const r = await fetchPage(url, {}, 12000);
            const g = r ? r.text.match(GOOGLE) : null;
            return g ? [g[0]] : [];
        }
        if (low.includes('nexdrive')) {
            const r = await fetchPage(url, {}, 12000);
            if (!r || !r.ok) return [];
            const m = r.text.match(FASTD);
            if (!m) return [];
            const r2 = await fetchPage(m[0], {}, 12000);
            const g = r2 ? r2.text.match(GOOGLE) : null;
            return g ? [g[0]] : [];
        }
        if (low.includes('gdflix') || low.includes('gdlink')) {
            const r = await fetchPage(url, {}, 12000);
            if (!r || !r.ok) return [url];
            const found = [...(r.text.match(GOFILE) || [])];
            for (const m of r.text.match(GOFLIX) || []) {
                const r2 = await fetchPage(m, {}, 12000);
                if (!r2) continue;
                found.push(...(r2.text.match(GOFILE) || []));
                found.push(...(r2.text.match(VIKING_F) || []));
            }
            return found.length ? [...new Set(found)] : [url];
        }
        if (low.includes('hubcloud')) {
            const r = await fetchPage(url, {}, 12000);
            if (!r || !r.ok) return [url];
            const m = r.text.match(GAMER);
            if (!m) return [url];
            const r2 = await fetchPage(m[0], {}, 12000);
            if (!r2) return [url];
            const cands = [...new Set([...(r2.text.match(PIXEL) || []), ...(r2.text.match(GOFILE) || [])])];
            return cands.length ? [...cands, url] : [url];
        }
        if (low.includes('vikingfile.com') && low.includes('/f/')) {
            const r = await fetchPage(url, { headers: { Range: 'bytes=0-0' } }, 12000);
            if (!r) return [url];
            return r.url.includes('/download/') ? [r.url] : [url];
        }
        if (low.includes('kmhd.eu')) {
            const r = await fetchPage(url, {}, 12000);
            if (!r || !r.ok) return [url];
            const found = extractAnchors(r.text, url)
                .map(a => a.href)
                .filter(h => h.startsWith('http') && KMHD_HOST.test(h));
            return found.length ? [...new Set(found)] : [url];
        }
        return [url];
    };

    const out = [];
    const seen = new Set();
    let hops = 0;
    for (const it of items || []) {
        const url = typeof it === 'string' ? it : it?.url;
        if (!url) continue;
        let nextUrls;
        if (UNWRAP.test(url)) {
            if (hops < limit) {
                hops++;
                nextUrls = await closer(url);
            } else if (url.toLowerCase().includes('nexdrive') || url.toLowerCase().includes('fastdl.zip')) {
                nextUrls = [];
            } else {
                nextUrls = [url];
            }
        } else {
            nextUrls = [url];
        }
        for (const u of nextUrls) {
            if (!u || seen.has(u)) continue;
            seen.add(u);
            out.push(typeof it === 'object' ? { ...it, url: u } : { url: u });
        }
    }
    return out;
}

export function toStreamResult(items, serverLabel, defaultHeaders = {}) {
    if (!Array.isArray(items) || !items.length) return null;
    const mapped = items
        .filter(it => it && typeof it.url === 'string' && it.url.startsWith('http'))
        .map(it => {
            const tags = Array.isArray(it.tags) ? it.tags : extractTags(it.name || '', it.url);
            const quality = tags.find(t => /^(2160p|1080p|720p|540p|480p|400p|360p)$/i.test(t)) || 'Auto';
            const lower = it.url.toLowerCase();
            const type = lower.includes('.m3u8') ? 'hls' : (lower.includes('.mpd') ? 'dash' : 'mp4');
            return {
                url: it.url,
                server: it.name ? `${serverLabel} - ${it.name}` : serverLabel,
                label: it.name || serverLabel,
                quality,
                type,
                headers: it.headers || defaultHeaders,
            };
        });
    return formatStreamResult(mapped, defaultHeaders);
}