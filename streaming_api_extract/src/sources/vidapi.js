import { USER_AGENT } from '../utils/helpers.js';

const VA_EMBED_BASES = ['https://vaplayer.ru', 'https://streamimdb.ru'];
const VA_EMBED_BASE = VA_EMBED_BASES[0];
const DEFAULT_API_BASE = 'https://streamdata.vaplayer.ru/api.php';
const EMBED_ORIGIN = 'https://nextgencloudfabric.com';
const STATIC_PL_RE = /\/pl(?:c|i)?\/[A-Za-z0-9_-]{40,160}/i;

export const VERIFY_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${EMBED_ORIGIN}/`,
    Origin: EMBED_ORIGIN,
};

const wasmModuleCache = new Map();

function parseHostToken(text) {
    if (text == null) return '';
    const t = String(text).trim();
    if (!t) return '';
    if (t.startsWith('{') || t.startsWith('[')) {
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

async function fetchEmbedSrcFromBase(embedBase, embedPath) {
    const vaSrcUrl = `${embedBase}/embed/va_src.php?path=${encodeURIComponent(embedPath)}`;
    const baseHeaders = {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
        Referer: `${embedBase}/`,
    };

    try {
        const res = await fetch(vaSrcUrl, {
            headers: baseHeaders,
            signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.src) return { src: data.src, wrapperBase: embedBase };
        }
    } catch { }

    try {
        const pageRes = await fetch(`${embedBase}${embedPath}`, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${embedBase}/`,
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
        return data?.src ? { src: data.src, wrapperBase: embedBase } : null;
    } catch {
        return null;
    }
}

async function fetchEmbedSrc(embedPath) {
    for (const embedBase of VA_EMBED_BASES) {
        const result = await fetchEmbedSrcFromBase(embedBase, embedPath);
        if (result?.src) return result;
    }
    return null;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const embedPath = isTv ? `/embed/tv/${id}/${s}/${e}` : `/embed/movie/${id}`;

    try {
        const resolvedEmbed = await fetchEmbedSrc(embedPath);
        if (!resolvedEmbed?.src) return null;

        const { src: rawSrc, wrapperBase } = resolvedEmbed;
        const embedUrl = rawSrc.startsWith('http') ? rawSrc : `${wrapperBase || VA_EMBED_BASE}${rawSrc}`;
        const embedOrigin = new URL(embedUrl).origin;

        const embedRes = await fetch(embedUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${wrapperBase || VA_EMBED_BASE}/`,
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!embedRes.ok) return null;

        const html = await embedRes.text();
        const tokenMatch = html.match(/"apiToken"\s*:\s*"([^"]+)"/) || html.match(/'apiToken'\s*:\s*'([^']+)'/);
        const apiToken = tokenMatch?.[1];
        if (!apiToken) return null;

        const apiUrlMatch = html.match(/"streamDataApiUrl"\s*:\s*"([^"]+)"/);
        const apiBase = apiUrlMatch?.[1] ? apiUrlMatch[1].replace(/\\\//g, '/') : DEFAULT_API_BASE;

        const apiHeaders = {
            Accept: 'application/json',
            Origin: embedOrigin,
            Referer: `${embedOrigin}/`,
            'User-Agent': USER_AGENT,
        };

        const dataUrl = `${apiBase}?tmdb=${encodeURIComponent(id)}&type=${type}${isTv ? `&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}` : ''}&stream_urls&api_token=${encodeURIComponent(apiToken)}`;

        const apiRes = await fetch(dataUrl, {
            headers: apiHeaders,
            signal: AbortSignal.timeout(10000),
        });
        if (!apiRes.ok) return null;

        const payload = await apiRes.json().catch(() => null);
        if (!payload || !payload.data) return null;

        let rawStreams = [];
        const va = payload.vp || payload.va;

        if (Array.isArray(payload.data.stream_urls)) {
            rawStreams = payload.data.stream_urls;
        } else if (typeof payload.data.stream_urls === 'string' && va) {
            rawStreams = await decryptStreamUrls(payload.data.stream_urls, va, apiHeaders);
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
                            Origin: embedOrigin,
                            Referer: `${embedOrigin}/`,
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
            Referer: `${embedOrigin}/`,
            Origin: embedOrigin,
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
                server: rawStreams.length > 1 ? `VidAPI - Server ${i + 1}` : 'VidAPI',
                quality: 'Auto',
                type: streamType,
                headers: playbackHeaders,
                skipProxy: false,
            });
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
                return res.end(rewriteM3u8(stampedBody, url, '&va=1&tt=1'));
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