import { fetchJson, fetchText, formatStreamResult } from '../utils/helpers.js';

const BASE_URL = 'https://vidsrc.mov';
const SH_BASE = 'https://vidsrc.sh';
const DATA_FALLBACK_HOST = 'data.vidsrc.sh';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const STATICP_RE = /\/staticp\/([0-9a-f]{32})\/[0-9a-f]{32}\/[A-Za-z0-9_-]{22}-([0-9a-f]{1,10})\.jpg(?:$|\?|#)/i;

const wasmModuleCache = new Map();

function extractIframeSrc(html) {
    if (!html) return null;
    const match = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    return match?.[1] || null;
}

function extractPlayerPath(html, origin) {
    if (!html) return null;
    const match = html.match(/["']((?:https?:\/\/[^"']+)?\/embed\/player\/[^"']+)["']/i);
    if (!match?.[1]) return null;
    const raw = match[1].replace(/\\\//g, '/');
    return raw.startsWith('http') ? raw : `${origin}${raw.startsWith('/') ? '' : '/'}${raw}`;
}

function extractConfig(html) {
    if (!html) return null;
    const marker = html.indexOf('window.CONFIG');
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

    const apiToken = html.match(/"apiToken"\s*:\s*"([^"]+)"/)?.[1] || '';
    const api = html.match(/"api"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\\//g, '/') || '';
    const streamBase = html.match(/"streamBase"\s*:\s*"([^"]+)"/)?.[1]?.replace(/\\\//g, '/') || '';
    const streamApiHost = html.match(/"streamApiHost"\s*:\s*"([^"]+)"/)?.[1] || '';
    return { apiToken, api, streamBase, streamApiHost };
}

function getWasmModule(vs, headers) {
    const key = vs.wasm_url ? `u:${vs.w ?? vs.wasm_url}` : `b:${vs.w ?? 'inline'}`;
    if (wasmModuleCache.has(key)) return wasmModuleCache.get(key);

    const promise = (async () => {
        let bytes;
        if (vs.wasm_url) {
            const res = await fetch(vs.wasm_url, {
                headers,
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) throw new Error(`WASM HTTP ${res.status}`);
            bytes = await res.arrayBuffer();
        } else if (vs.wasm) {
            bytes = Buffer.from(vs.wasm, 'base64');
        } else {
            throw new Error('Missing WASM source');
        }
        return await WebAssembly.compile(bytes);
    })().catch(err => {
        wasmModuleCache.delete(key);
        throw err;
    });

    wasmModuleCache.set(key, promise);
    return promise;
}

async function decryptStreamUrls(json, headers) {
    const raw = json?.data?.stream_urls;
    if (Array.isArray(raw)) return raw.filter(Boolean);
    if (typeof raw !== 'string' || !raw || !json?.vs) return [];

    const mod = await getWasmModule(json.vs, headers);
    const inst = await WebAssembly.instantiate(mod, {});
    const ex = inst.exports;
    const enc = Buffer.from(raw, 'base64');
    const ptr = ex.alloc(enc.length);
    new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
    const outLen = ex.decrypt(ptr, enc.length);
    if (!outLen || outLen <= 0) return [];
    const text = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ptr + 12, outLen));
    return text.split('\n').map(s => s.trim()).filter(Boolean);
}

function parseToken(text) {
    if (text == null) return '';
    const t = String(text).trim();
    if (t && (t.charAt(0) === '{' || t.charAt(0) === '[')) {
        try {
            const j = JSON.parse(t);
            if (typeof j === 'string') return j;
            if (j && typeof j === 'object') return j.token || j.data || j.string || j.result || '';
        } catch { }
    }
    return t;
}

function applyToken(url, token) {
    if (!token) return url;
    if (url.includes('__TOKEN__')) return url.split('__TOKEN__').join(token);
    return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

function swapHost(urlStr, host) {
    if (!host) return urlStr;
    try {
        const u = new URL(urlStr);
        u.host = host;
        return u.toString();
    } catch {
        return urlStr;
    }
}

function withApiToken(urlStr, apiToken) {
    if (!apiToken) return urlStr;
    return `${urlStr}${urlStr.includes('?') ? '&' : '?'}api_token=${encodeURIComponent(apiToken)}`;
}

function photoBytes(url) {
    const m = STATICP_RE.exec(String(url || ''));
    if (!m) return 0;
    const b = parseInt(m[2], 16) - parseInt(m[1].slice(0, 7), 16);
    return b > 0 && b < 50000000 ? b : 0;
}

function stampM3u8Lines(body, baseUrl, token) {
    if (!token) return body;
    return body.split('\n').map(line => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
            return trimmed.replace(/URI="([^"]+)"/g, (_, uri) => {
                try {
                    const abs = new URL(uri, baseUrl).href;
                    if (abs.includes('token=') || abs.includes('cast_token=')) return `URI="${uri}"`;
                    return `URI="${applyToken(abs, token)}"`;
                } catch {
                    return `URI="${uri}"`;
                }
            });
        }
        try {
            const abs = new URL(trimmed, baseUrl).href;
            if (abs.includes('token=') || abs.includes('cast_token=')) return line;
            return applyToken(abs, token);
        } catch {
            return line;
        }
    }).join('\n');
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const movUrl = isTv
        ? `${BASE_URL}/embed/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/embed/movie/${encodeURIComponent(id)}`;

    try {
        const movHtml = await fetchText(movUrl, {
            headers: { 'User-Agent': UA },
            signal: AbortSignal.timeout(8000),
        });

        const shIframeUrl = extractIframeSrc(movHtml) || (isTv
            ? `${SH_BASE}/embed/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}-${encodeURIComponent(e)}`
            : `${SH_BASE}/embed/movie/${encodeURIComponent(id)}/`);

        await fetchText(shIframeUrl, {
            headers: {
                'User-Agent': UA,
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(8000),
        }).catch(() => null);

        const vsSrcUrl = isTv
            ? `${SH_BASE}/vs_src.php?type=tv&id=${encodeURIComponent(id)}&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}`
            : `${SH_BASE}/vs_src.php?type=movie&id=${encodeURIComponent(id)}`;

        const vsSrcData = await fetchJson(vsSrcUrl, {
            headers: {
                'User-Agent': UA,
                Referer: `${SH_BASE}/`,
            },
            signal: AbortSignal.timeout(8000),
        });

        const landingUrl = vsSrcData?.src;
        if (!landingUrl || typeof landingUrl !== 'string') return null;

        const embedOrigin = new URL(landingUrl).origin;

        const landingHtml = await fetchText(landingUrl, {
            headers: {
                'User-Agent': UA,
                Referer: `${SH_BASE}/`,
            },
            signal: AbortSignal.timeout(8000),
        });

        const playerUrl = extractPlayerPath(landingHtml, embedOrigin);
        if (!playerUrl) return null;

        const playerHtml = await fetchText(playerUrl, {
            headers: {
                'User-Agent': UA,
                Referer: `${embedOrigin}/`,
            },
            signal: AbortSignal.timeout(8000),
        });

        const cfg = extractConfig(playerHtml);
        if (!cfg) return null;

        const apiHeaders = {
            Accept: 'application/json',
            'User-Agent': UA,
            Origin: embedOrigin,
            Referer: `${embedOrigin}/`,
        };

        let baseApiUrl = isTv
            ? `${cfg.streamBase || `https://${DATA_FALLBACK_HOST}/api.php?type=tv&tmdb=${encodeURIComponent(id)}`}&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}&stream_urls`
            : (cfg.api || `https://${DATA_FALLBACK_HOST}/api.php?type=movie&tmdb=${encodeURIComponent(id)}&stream_urls`);

        if (!baseApiUrl.includes('stream_urls')) {
            baseApiUrl += `${baseApiUrl.includes('?') ? '&' : '?'}stream_urls`;
        }

        let poolHost = cfg.streamApiHost || '';
        if (!poolHost) {
            const metaUrl = baseApiUrl.replace(/&stream_urls(?:=)?(?=&|$)/, '').replace(/\?stream_urls(?:=)?$/, '');
            const metaJson = await fetchJson(metaUrl, {
                headers: apiHeaders,
                signal: AbortSignal.timeout(8000),
            }).catch(() => null);
            if (metaJson?.data?.stream_urls_api_host) {
                poolHost = metaJson.data.stream_urls_api_host;
            }
        }

        const targetStreamUrl = withApiToken(swapHost(baseApiUrl, poolHost), cfg.apiToken);
        let streamJson = await fetchJson(targetStreamUrl, {
            headers: apiHeaders,
            signal: AbortSignal.timeout(10000),
        }).catch(() => null);

        if ((!streamJson || String(streamJson.status_code || streamJson.status) !== '200' || !streamJson.data?.stream_urls) && poolHost) {
            const freshPlayerHtml = await fetchText(playerUrl, {
                headers: {
                    'User-Agent': UA,
                    Referer: `${embedOrigin}/`,
                },
                signal: AbortSignal.timeout(8000),
            }).catch(() => null);
            const freshCfg = extractConfig(freshPlayerHtml) || cfg;
            const fallbackUrl = withApiToken(swapHost(baseApiUrl, DATA_FALLBACK_HOST), freshCfg.apiToken);
            streamJson = await fetchJson(fallbackUrl, {
                headers: apiHeaders,
                signal: AbortSignal.timeout(10000),
            }).catch(() => null);
        }

        if (!streamJson?.data?.stream_urls) return null;

        const rawStreams = await decryptStreamUrls(streamJson, apiHeaders);
        if (!rawStreams.length) return null;

        const genToken = streamJson.gen_token || cfg.apiToken || '';
        const tokenCache = new Map();

        const getHostToken = async origin => {
            if (!origin) return '';
            if (tokenCache.has(origin)) return tokenCache.get(origin);
            const p = (async () => {
                try {
                    const url = `${origin}/generate.php${genToken ? `?api_token=${encodeURIComponent(genToken)}` : ''}`;
                    const text = await fetchText(url, {
                        headers: apiHeaders,
                        signal: AbortSignal.timeout(6000),
                    });
                    return parseToken(text);
                } catch {
                    return '';
                }
            })();
            tokenCache.set(origin, p);
            return p;
        };

        const allUrls = [];
        const seen = new Set();

        const stampedList = await Promise.all(
            rawStreams.map(async (rawUrl, idx) => {
                if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.startsWith('http')) return null;
                let origin = '';
                try { origin = new URL(rawUrl).origin; } catch { return null; }
                const tok = await getHostToken(origin);
                const finalUrl = applyToken(rawUrl, tok);
                return { finalUrl, idx };
            })
        );

        for (const item of stampedList) {
            if (!item?.finalUrl || seen.has(item.finalUrl)) continue;
            seen.add(item.finalUrl);

            const type = item.finalUrl.includes('.mp4')
                ? 'mp4'
                : item.finalUrl.includes('.mpd')
                    ? 'dash'
                    : 'hls';

            allUrls.push({
                url: item.finalUrl,
                server: `VidsrcMov - Server ${item.idx + 1}`,
                quality: 'Auto',
                type,
                headers: {
                    'User-Agent': UA,
                    Origin: embedOrigin,
                    Referer: `${embedOrigin}/`,
                },
            });
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}

export async function proxyStream({ url, res, headers, proxyUtils: { fetchUpstream, rewriteM3u8 } }) {
    try {
        const reqHeaders = headers || { 'User-Agent': UA };
        const upstream = await fetchUpstream(url, 0, reqHeaders);
        if (!upstream) return res.end();

        const cut = photoBytes(url);
        if (cut > 0) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            const buf = Buffer.concat(chunks);
            const stripped = buf.length > cut ? buf.subarray(cut) : buf;
            res.setHeader('Content-Type', 'video/mp2t');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.end(stripped);
        }

        const ct = (upstream.headers?.['content-type'] || '').toLowerCase();
        const isM3u8 = ct.includes('mpegurl') || ct.includes('m3u8') || /\/(?:plp?|pla)\//i.test(url) || /\.m3u8?(\?|$)/i.test(url);

        if (isM3u8) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            let body = Buffer.concat(chunks).toString('utf8');
            let tok = '';
            try { tok = new URL(url).searchParams.get('token') || ''; } catch { }
            body = stampM3u8Lines(body, url, tok);

            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.end(rewriteM3u8(body, url, ''));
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