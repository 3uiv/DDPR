import vm from 'node:vm';
import { formatStreamResult, resolveImdbId, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://api.insertunit.ws';
const REFERER_ORIGIN = 'https://zoryva.me';
const LOCKED_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const INSERTUNIT_HEADERS = {
    'User-Agent': LOCKED_UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function extractBalancedArray(html, keyName) {
    const match = html.match(new RegExp(`\\b${keyName}\\s*:\\s*\\[`));
    if (!match) return null;

    const start = html.indexOf('[', match.index);
    if (start === -1) return null;

    let depth = 0;
    let inStr = false;
    let quoteChar = '';
    let escaped = false;

    for (let i = start; i < html.length; i++) {
        const ch = html[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (inStr) {
            if (ch === quoteChar) inStr = false;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inStr = true;
            quoteChar = ch;
            continue;
        }
        if (ch === '[') depth++;
        else if (ch === ']') {
            depth--;
            if (depth === 0) {
                const raw = html.slice(start, i + 1);
                try {
                    return JSON.parse(raw);
                } catch {
                    try {
                        return vm.runInNewContext(`(${raw})`, {}, { timeout: 100 });
                    } catch {
                        return null;
                    }
                }
            }
        }
    }

    return null;
}

function normalizeStreamUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const cleaned = raw.replace(/\\\//g, '/').trim();
    if (!cleaned) return '';
    if (cleaned.startsWith('//')) return `https:${cleaned}`;
    if (cleaned.startsWith('/')) return `${BASE_URL}${cleaned}`;
    return cleaned;
}

async function verifyMasterM3u8(url) {
    try {
        const res = await fetch(url, {
            headers: INSERTUNIT_HEADERS,
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return false;
        const text = await res.text();
        return text.trimStart().startsWith('#EXTM3U');
    } catch {
        return false;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const imdbId = await resolveImdbId(id, isTv, apiKey).catch(() => null);

    const embedUrls = [];
    if (imdbId && /^tt\d+$/i.test(imdbId)) {
        embedUrls.push(`${BASE_URL}/embed/imdb/${encodeURIComponent(imdbId)}`);
    }
    embedUrls.push(`${BASE_URL}/embed/tmdb/${encodeURIComponent(id)}`);

    const embedHeaders = {
        'User-Agent': LOCKED_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: `${REFERER_ORIGIN}/`,
    };

    try {
        let html = '';
        for (const embedUrl of embedUrls) {
            try {
                const res = await fetch(embedUrl, {
                    headers: embedHeaders,
                    signal: AbortSignal.timeout(10000),
                });
                if (!res.ok) continue;
                const body = await res.text();
                if (body && (body.includes('hls:') || body.includes('"hls"') || body.includes('seasons:'))) {
                    html = body;
                    break;
                }
            } catch { }
        }

        if (!html) return null;

        const candidates = [];
        const seen = new Set();

        if (isTv) {
            const seasons = extractBalancedArray(html, 'seasons');
            if (Array.isArray(seasons)) {
                const targetSeason = Number(s);
                const targetEpisode = Number(e);

                for (const seasonItem of seasons) {
                    if (!seasonItem || Number(seasonItem.season) !== targetSeason) continue;
                    const episodes = Array.isArray(seasonItem.episodes) ? seasonItem.episodes : [];
                    for (const epItem of episodes) {
                        if (!epItem || Number(epItem.episode) !== targetEpisode) continue;
                        const hlsUrl = normalizeStreamUrl(epItem.hls);
                        if (hlsUrl && hlsUrl.startsWith('http') && !seen.has(hlsUrl)) {
                            seen.add(hlsUrl);
                            candidates.push({
                                url: hlsUrl,
                                server: seasonItem.title ? `InsertUnit - ${seasonItem.title}` : 'InsertUnit',
                            });
                        }
                    }
                }
            }
        } else {
            const hlsMatch = html.match(/\bhls\s*:\s*["']([^"']+)["']/i) || html.match(/"hls"\s*:\s*"([^"]+)"/i);
            const hlsUrl = normalizeStreamUrl(hlsMatch?.[1]);
            if (hlsUrl && hlsUrl.startsWith('http') && !seen.has(hlsUrl)) {
                seen.add(hlsUrl);
                candidates.push({
                    url: hlsUrl,
                    server: 'InsertUnit',
                });
            }
        }

        if (!candidates.length) return null;

        const verified = await Promise.all(
            candidates.map(async cand => {
                const ok = await verifyMasterM3u8(cand.url);
                if (!ok) return null;
                return {
                    url: cand.url,
                    server: cand.server,
                    quality: 'Auto',
                    type: 'hls',
                    headers: INSERTUNIT_HEADERS,
                };
            })
        );

        const allUrls = verified.filter(Boolean);
        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}

export async function proxyStream({ url, res, proxyUtils: { fetchUpstream, rewriteM3u8 } }) {
    try {
        const upstream = await fetchUpstream(url, 0, INSERTUNIT_HEADERS);
        if (!upstream) return res.end();

        const ct = (upstream.headers?.['content-type'] || '').toLowerCase();
        const isM3u8 = ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8?(\?|$)/i.test(url);

        if (isM3u8) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            const body = Buffer.concat(chunks).toString('utf8');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.end(rewriteM3u8(body, url, '&iu=1'));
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