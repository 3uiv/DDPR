import { getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const API_BASE = 'https://api.cyneva.space';
const SITE_ORIGIN = 'https://cyneva.space';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const SUPPORTED_LANGUAGES = [
    { code: 'en', label: 'English' },
    { code: 'ja', label: 'Japanese' },
    { code: 'ko', label: 'Korean' },
    { code: 'hi', label: 'Hindi' },
    { code: 'es', label: 'Spanish' },
    { code: 'fr', label: 'French' },
];

const LANG_MAP = new Map(SUPPORTED_LANGUAGES.map(l => [l.code, l.label]));

const SSE_HEADERS = {
    'User-Agent': UA,
    Accept: 'text/event-stream',
    Origin: SITE_ORIGIN,
    Referer: `${SITE_ORIGIN}/`,
    'Accept-Language': 'en-US,en;q=0.9',
};

const JSON_HEADERS = {
    'User-Agent': UA,
    Accept: 'application/json',
    Origin: SITE_ORIGIN,
    Referer: `${SITE_ORIGIN}/`,
    'Accept-Language': 'en-US,en;q=0.9',
};

function unwrapSourceUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;

    if (rawUrl.startsWith('http') && !rawUrl.includes('/api/v1/proxy/')) {
        return {
            url: rawUrl,
            headers: {
                'User-Agent': UA,
                Referer: `${SITE_ORIGIN}/`,
                Origin: SITE_ORIGIN,
            },
        };
    }

    let full;
    try {
        full = new URL(rawUrl, API_BASE);
    } catch {
        return null;
    }

    const token = full.searchParams.get('token');
    if (token && token.includes('.')) {
        const parts = token.split('.');
        for (const part of parts) {
            if (!part) continue;
            try {
                const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
                if (payload?.u && typeof payload.u === 'string' && payload.u.startsWith('http')) {
                    const headers = {
                        'User-Agent': UA,
                        ...(payload.h && typeof payload.h === 'object' ? payload.h : {}),
                    };
                    return { url: payload.u, headers };
                }
            } catch { }
        }
    }

    return {
        url: full.href,
        headers: {
            'User-Agent': UA,
            Referer: `${SITE_ORIGIN}/`,
            Origin: SITE_ORIGIN,
        },
    };
}

function extractItemsFromData(data) {
    const list = [];
    if (!data || typeof data !== 'object') return list;

    if (Array.isArray(data.sources)) {
        for (const s of data.sources) {
            if (s?.url && typeof s.url === 'string') list.push(s);
        }
    }

    if (data.bestSource?.url && typeof data.bestSource.url === 'string') {
        list.push(data.bestSource);
    }

    return list;
}

function buildQuery(isTv, s, e, lang, origLang) {
    const params = new URLSearchParams();
    if (isTv) {
        params.set('season', String(s));
        params.set('episode', String(e));
    }
    if (lang) params.set('lang', lang);
    if (origLang) params.set('ol', origLang);
    params.set('mode', 'balanced');
    params.set('hevc', '1');
    return params.toString();
}

async function fetchSseSources(basePath, query, timeoutMs) {
    const res = await fetch(`${API_BASE}${basePath}/sse?${query}`, {
        headers: SSE_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok || !res.body) return null;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = '';

    const items = [];
    const seen = new Set();

    const ingestData = data => {
        for (const item of extractItemsFromData(data)) {
            const key = item.id || item.url;
            if (!seen.has(key)) {
                seen.add(key);
                items.push(item);
            }
        }
    };

    const processLine = line => {
        const trimmed = line.trim();
        if (!trimmed) {
            currentEvent = '';
            return false;
        }
        if (trimmed.startsWith('event:')) {
            currentEvent = trimmed.slice(6).trim();
            return false;
        }
        if (trimmed.startsWith('data:')) {
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr) return false;
            try {
                ingestData(JSON.parse(jsonStr));
            } catch { }
            if (currentEvent === 'complete' && items.length > 0) {
                return true;
            }
        }
        return false;
    };

    outer: while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
            if (processLine(line)) {
                try { await reader.cancel(); } catch { }
                break outer;
            }
        }
    }

    if (buffer.trim()) {
        processLine(buffer);
    }

    return items;
}

async function fetchJsonSources(basePath, query, timeoutMs) {
    const res = await fetch(`${API_BASE}${basePath}?${query}`, {
        headers: JSON_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    return extractItemsFromData(data);
}

async function fetchForLanguage(basePath, isTv, s, e, lang, origLang, timeoutMs) {
    const query = buildQuery(isTv, s, e, lang, origLang);
    try {
        const sseItems = await fetchSseSources(basePath, query, timeoutMs);
        if (Array.isArray(sseItems) && sseItems.length > 0) {
            return { lang, items: sseItems };
        }
    } catch { }

    try {
        const jsonItems = await fetchJsonSources(basePath, query, Math.min(timeoutMs, 8000));
        return { lang, items: jsonItems };
    } catch {
        return { lang, items: [] };
    }
}

export async function getStream(args) {
    const { id, s, e, sdk, config } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const basePath = isTv
        ? `/api/v1/streams/tv/${encodeURIComponent(id)}`
        : `/api/v1/streams/movie/${encodeURIComponent(id)}`;

    let origLang = String(args?.ol || args?.origLang || '').trim().toLowerCase();
    if (!origLang) {
        try {
            const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
            origLang = String(meta?.originalLanguage || meta?.original_language || '').trim().toLowerCase();
        } catch { }
    }

    const requestedLang = String(args?.lang || args?.language || '').trim().toLowerCase();
    const targetLangs = [];
    const addLang = code => {
        const c = String(code || '').trim().toLowerCase();
        if (c && !targetLangs.includes(c)) targetLangs.push(c);
    };

    if (requestedLang) {
        addLang(requestedLang);
    } else {
        for (const l of SUPPORTED_LANGUAGES) addLang(l.code);
        if (origLang) addLang(origLang);
    }

    const timeoutMs = Math.min(config?.timeout || 20000, 12000);

    try {
        const results = await Promise.allSettled(
            targetLangs.map(lang => fetchForLanguage(basePath, isTv, s, e, lang, origLang, timeoutMs))
        );

        const allUrls = [];
        const seen = new Set();

        for (const res of results) {
            if (res.status !== 'fulfilled' || !res.value?.items?.length) continue;
            const { lang, items } = res.value;

            for (const src of items) {
                const unwrapped = unwrapSourceUrl(src?.url);
                if (!unwrapped?.url || seen.has(unwrapped.url)) continue;
                seen.add(unwrapped.url);

                const srcLangs = Array.isArray(src.languages) && src.languages.length > 0
                    ? src.languages.map(l => String(l).trim().toLowerCase()).filter(Boolean)
                    : [lang];
                const primaryLang = srcLangs[0] || lang;
                const langLabel = LANG_MAP.get(primaryLang) || primaryLang.toUpperCase();
                const quality = src.quality || (src.resolution ? `${src.resolution}p` : 'Auto');
                const type = src.kind === 'mp4'
                    ? 'mp4'
                    : src.kind === 'dash' || unwrapped.url.includes('.mpd')
                        ? 'dash'
                        : unwrapped.url.includes('.mp4')
                            ? 'mp4'
                            : 'hls';

                const baseServer = src.serverName || src.providerLabel || src.providerId || 'Direct';

                allUrls.push({
                    url: unwrapped.url,
                    server: `Cyneva - ${baseServer} [${langLabel}]`,
                    quality,
                    type,
                    headers: unwrapped.headers,
                });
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