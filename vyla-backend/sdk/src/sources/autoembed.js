import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const WRAPPER_BASE = 'https://player.autoembed.me';
const DEFAULT_API_BASE = 'https://streamdata.vaplayer.ru/api.php';
const EMBED_ORIGIN = 'https://nextgencloudfabric.com';
const STATIC_PL_RE = /\/pl(?:c|i)?\/[A-Za-z0-9_-]{40,160}/i;

export const VERIFY_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${EMBED_ORIGIN}/`,
    Origin: EMBED_ORIGIN,
};

const wasmModuleCache = new Map();

function extractConfig(html) {
    if (!html) return null;
    const marker = html.search(/(?:const|let|var)\s+CONFIG\s*=|window\.CONFIG\s*=/);
    if (marker !== -1) {
        const start = html.indexOf('{', marker);
        if (start !== -1) {
            let depth = 0;
            let inStr = false;
            let escaped = false;
            for (let i = start; i < html.length; i++) {
                const ch = html[i];
                if (escaped) { escaped = false; continue; }
                if (ch === '\\') { escaped = true; continue; }
                if (ch === '"') { inStr = !inStr; continue; }
                if (inStr) continue;
                if (ch === '{') depth++;
                else if (ch === '}') {
                    depth--;
                    if (depth === 0) {
                        try {
                            return JSON.parse(html.slice(start, i + 1));
                        } catch { break; }
                    }
                }
            }
        }
    }

    const apiToken = html.match(/"apiToken"\s*:\s*"([^"]+)"/)?.[1]
        || html.match(/'apiToken'\s*:\s*'([^']+)'/)?.[1]
        || '';
    const streamDataApiUrl = html.match(/"streamDataApiUrl"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\\//g, '/') || '';
    return apiToken ? { apiToken, streamDataApiUrl } : null;
}

function parseHostToken(text) {
    if (text == null) return '';
    const t = String(text).trim();
    if (!t) return '';
    if (t.startsWith('{') || t.charAt(0) === '[') {
        try {
            const j = JSON.parse(t);
            if (typeof j === 'string') return j;
            if (j && typeof j === 'object') return j.token || j.data || j.string || j.result || '';
        } catch { }
    }
    return t;
}

function applyHostToken(url, token) {
    if (!token) return url;
    if (url.includes('__TOKEN__')) return url.split('__TOKEN__').join(token);
    return `${url}${url.includes('?') ? '&' : '?'}token=${token}`;
}

async function getWasmModule(va, headers) {
    const cacheKey = va.wasm_url ? `u:${va.w ?? va.wasm_url}` : `b:${va.w ?? 'inline'}`;
    if (wasmModuleCache.has(cacheKey)) {
        return wasmModuleCache.get(cacheKey);
    }

    const promise = (async () => {
        let bytes;
        if (va.wasm_url) {
            const res = await fetch(va.wasm_url, {
                headers,
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) throw new Error(`WASM HTTP ${res.status}`);
            bytes = await res.arrayBuffer();
        } else if (va.wasm) {
            bytes = Buffer.from(va.wasm, 'base64');
        } else {
            return null;
        }
        return await WebAssembly.compile(bytes);
    })().catch(err => {
        wasmModuleCache.delete(cacheKey);
        throw err;
    });

    wasmModuleCache.set(cacheKey, promise);
    return promise;
}

async function decryptStreamUrls(encB64, va, headers) {
    const mod = await getWasmModule(va, headers);
    if (!mod) return [];

    const inst = await WebAssembly.instantiate(mod, {});
    const ex = inst.exports;
    const enc = new Uint8Array(Buffer.from(encB64, 'base64'));
    const ptr = ex.alloc(enc.length);
    new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
    const outLen = ex.decrypt(ptr, enc.length);

    if (!outLen || outLen <= 0) return [];
    const txt = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ptr + 12, outLen));
    return txt.split('\n').map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
}

async function fetchEmbedSrc(embedPath) {
    const vaSrcUrl = `${WRAPPER_BASE}/embed/va_src.php?path=${encodeURIComponent(embedPath)}`;
    const baseHeaders = {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
        Referer: `${WRAPPER_BASE}${embedPath}`,
        'X-Requested-With': 'XMLHttpRequest',
    };

    try {
        const res = await fetch(vaSrcUrl, {
            headers: baseHeaders,
            signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.src) return data.src;
        }
    } catch { }

    try {
        const pageRes = await fetch(`${WRAPPER_BASE}${embedPath}`, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${WRAPPER_BASE}/`,
            },
            signal: AbortSignal.timeout(8000),
        });

        const rawCookies = typeof pageRes.headers.getSetCookie === 'function'
            ? pageRes.headers.getSetCookie()
            : [pageRes.headers.get('set-cookie')].filter(Boolean);

        const cookie = rawCookies
            .map(c => c.split(';')[0].trim())
            .filter(Boolean)
            .join('; ');

        const res = await fetch(vaSrcUrl, {
            headers: {
                ...baseHeaders,
                ...(cookie ? { Cookie: cookie } : {}),
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        return data?.src || null;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const embedPath = isTv ? `/embed/tv/${id}/${s}/${e}` : `/embed/movie/${id}`;

    try {
        const rawSrc = await fetchEmbedSrc(embedPath);
        if (!rawSrc || typeof rawSrc !== 'string') return null;

        const embedUrl = rawSrc.startsWith('http')
            ? rawSrc
            : `${WRAPPER_BASE}${rawSrc.startsWith('/') ? '' : '/'}${rawSrc}`;
        const embedOrigin = new URL(embedUrl).origin || EMBED_ORIGIN;

        const embedRes = await fetch(embedUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${WRAPPER_BASE}/`,
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!embedRes.ok) return null;

        const html = await embedRes.text();
        const cfg = extractConfig(html);
        const apiToken = cfg?.apiToken;
        if (!apiToken) return null;

        const apiBase = cfg.streamDataApiUrl || DEFAULT_API_BASE;
        const apiHeaders = {
            Accept: 'application/json',
            Origin: EMBED_ORIGIN,
            Referer: `${EMBED_ORIGIN}/`,
            'User-Agent': USER_AGENT,
        };

        const dataUrl = `${apiBase}?tmdb=${encodeURIComponent(id)}&type=${type}${isTv ? `&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}` : ''}&stream_urls&api_token=${encodeURIComponent(apiToken)}`;

        const apiRes = await fetch(dataUrl, {
            headers: apiHeaders,
            signal: AbortSignal.timeout(10000),
        });
        if (!apiRes.ok) return null;

        const apiData = await apiRes.json().catch(() => null);
        if (!apiData?.data) return null;

        let rawStreams = [];
        const va = apiData.va || apiData.vp;

        if (Array.isArray(apiData.data.stream_urls)) {
            rawStreams = apiData.data.stream_urls;
        } else if (typeof apiData.data.stream_urls === 'string' && va) {
            rawStreams = await decryptStreamUrls(apiData.data.stream_urls, va, apiHeaders);
        }

        if (!rawStreams.length) return null;

        const origins = [...new Set(rawStreams.map(u => {
            try { return new URL(u).origin; } catch { return ''; }
        }).filter(Boolean))];

        const originTokens = new Map();
        await Promise.allSettled(
            origins.map(async (origin) => {
                try {
                    const tokRes = await fetch(`${origin}/generate.php?api_token=${encodeURIComponent(apiToken)}`, {
                        headers: {
                            Accept: '*/*',
                            Origin: EMBED_ORIGIN,
                            Referer: `${EMBED_ORIGIN}/`,
                            'User-Agent': USER_AGENT,
                        },
                        signal: AbortSignal.timeout(6000),
                    });
                    if (!tokRes.ok) return;
                    const tokText = await tokRes.text();
                    const token = parseHostToken(tokText);
                    if (token) originTokens.set(origin, token);
                } catch { }
            })
        );

        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${EMBED_ORIGIN}/`,
            Origin: EMBED_ORIGIN,
        };

        const seen = new Set();
        const allUrls = [];

        for (let i = 0; i < rawStreams.length; i++) {
            const rawUrl = String(rawStreams[i] || '').trim();
            if (!/^https?:\/\//i.test(rawUrl)) continue;

            let origin = '';
            try { origin = new URL(rawUrl).origin; } catch { }
            const stampedUrl = applyHostToken(rawUrl, originTokens.get(origin) || '');

            if (seen.has(stampedUrl)) continue;
            seen.add(stampedUrl);

            let streamType = 'mp4';
            if (stampedUrl.includes('.mpd')) streamType = 'dash';
            else if (stampedUrl.includes('.m3u8') || STATIC_PL_RE.test(stampedUrl)) streamType = 'hls';

            allUrls.push({
                url: stampedUrl,
                server: rawStreams.length > 1 ? `AutoEmbed - Server ${i + 1}` : 'AutoEmbed',
                quality: 'Auto',
                type: streamType,
                headers: playbackHeaders,
                skipProxy: false,
            });
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}

function propagatePlaylistToken(body, masterUrl) {
    let parsed;
    try {
        parsed = new URL(masterUrl);
    } catch {
        return body;
    }
    const tokenName = parsed.searchParams.has('cast_token') ? 'cast_token' : (parsed.searchParams.has('token') ? 'token' : '');
    const tokenVal = tokenName ? parsed.searchParams.get(tokenName) : '';
    if (!tokenVal) return body;

    const stamp = (rawRef) => {
        try {
            const resolved = new URL(rawRef, parsed);
            if (resolved.origin !== parsed.origin || resolved.searchParams.has(tokenName)) return rawRef;
            resolved.searchParams.set(tokenName, tokenVal);
            return resolved.toString();
        } catch {
            return rawRef;
        }
    };

    return body
        .split(/\r?\n/)
        .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
                return line.replace(/URI="([^"]+)"/gi, (_, uri) => `URI="${stamp(uri)}"`);
            }
            return stamp(trimmed);
        })
        .join('\n');
}

export async function proxyStream({ url, res, proxyUtils: { fetchUpstream, rewriteM3u8 } }) {
    try {
        const upstream = await fetchUpstream(url, 0, VERIFY_HEADERS);
        if (!upstream) return res.end();

        const ct = (upstream.headers?.['content-type'] || '').toLowerCase();
        const maybeM3u8 = ct.includes('mpegurl') || ct.includes('m3u8') || ct.includes('text/plain') || /\.m3u8?(\?|$)/i.test(url) || STATIC_PL_RE.test(url);

        if (maybeM3u8) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            const buf = Buffer.concat(chunks);
            const text = buf.toString('utf8');

            if (text.trimStart().startsWith('#EXTM3U')) {
                const stampedBody = propagatePlaylistToken(text, url);
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.setHeader('Access-Control-Allow-Origin', '*');
                return res.end(rewriteM3u8(stampedBody, url, '&ae=1&tt=1'));
            }

            res.setHeader('Content-Type', ct || 'application/octet-stream');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.end(buf);
        }

        res.setHeader('Content-Type', ct || 'application/octet-stream');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        upstream.pipe(res);
    } catch {
        if (!res.headersSent) {
            res.statusCode = 502;
            res.end();
        }
    }
}