import { fetchText, formatStreamResult, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://vegaplay.im';
const FALLBACK_SEAL_KEY = Buffer.from('cGE0dS1zdHJlYW0tc2VhbC12MQ==', 'base64').toString('utf8');

function decodeSealedUrl(value, overrideKey) {
    if (typeof value !== 'string') return '';
    if (!value.startsWith('pa!~')) return value;
    try {
        const key = overrideKey || FALLBACK_SEAL_KEY;
        const raw = Buffer.from(value.slice(4), 'base64url').toString('latin1');
        return Array.from(raw, (ch, i) =>
            String.fromCharCode(ch.charCodeAt(0) ^ key.charCodeAt(i % key.length))
        ).join('');
    } catch {
        return '';
    }
}

function looksPlayableUrl(candidate) {
    if (typeof candidate !== 'string' || candidate.length < 16) return false;
    if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(candidate)) return false;
    return !/[\x00-\x20\x7f-\uffff]/.test(candidate);
}

function extractPlayerState(html) {
    const marker = html.indexOf('window.__PA_PLAY__');
    const start = marker < 0 ? -1 : html.indexOf('{', marker);
    if (start < 0) return null;
    for (let end = html.indexOf('}', start); end >= 0; end = html.indexOf('}', end + 1)) {
        try {
            return JSON.parse(html.slice(start, end + 1));
        } catch { }
    }
    return null;
}

function getHeight(stream) {
    const heights = (stream.qualities || []).map(q => {
        const match = String(q?.label || q?.slug || '').match(/\d{3,4}/);
        return parseInt(q?.height, 10) || (match ? parseInt(match[0], 10) : 0);
    });
    return Math.max(0, ...heights);
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const idStr = String(id).trim();
    const imdbId = /^tt\d+$/.test(idStr)
        ? idStr
        : await resolveImdbId(idStr, isTv, apiKey);
    if (!imdbId) return null;

    const pad = n => String(n).padStart(2, '0');
    const pageUrl = isTv
        ? `${BASE_URL}/series/${imdbId}/s-${pad(s)}/ep-${pad(e)}`
        : `${BASE_URL}/watch/${imdbId}`;

    try {
        const html = await fetchText(pageUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(10000),
        });

        if (!html) return null;

        const state = extractPlayerState(html);
        if (!state || !state.ok || !Array.isArray(state.streams)) return null;

        const keyMatch = html.match(/window\.__PA_SEAL_KEY__\s*=\s*"([^"]+)"/);
        const siteKey = keyMatch ? keyMatch[1] : null;
        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        const seen = new Set();
        const candidates = state.streams
            .filter(item => item && item.m3u8_url)
            .map(item => {
                let decoded = decodeSealedUrl(item.m3u8_url, siteKey);
                if (!looksPlayableUrl(decoded) && siteKey) {
                    decoded = decodeSealedUrl(item.m3u8_url);
                }
                const url = looksPlayableUrl(decoded) ? decoded : null;
                const height = getHeight(item);
                const langs = (item.languages || []).map(l => l && l.name).filter(Boolean);
                return { url, height, langs };
            })
            .filter(c => c.url && (c.height === 0 || c.height >= 720) && !seen.has(c.url) && seen.add(c.url))
            .sort((a, b) => b.height - a.height);

        const allUrls = candidates.map((c, idx) => {
            const langLabel = c.langs.length > 2
                ? 'Multi-Dub'
                : c.langs.length
                    ? c.langs.join(' / ')
                    : `Server ${idx + 1}`;
            const quality = c.height >= 2160 ? '2160p' : c.height > 0 ? `${c.height}p` : 'Auto';

            return {
                url: c.url,
                server: `VegaPlay - ${langLabel}`,
                quality,
                type: 'hls',
                headers: playbackHeaders,
            };
        });

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}