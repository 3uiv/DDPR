import { fetchText, formatStreamResult, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://hdplay4u.tv';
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

function normalizePlayableUrl(candidate) {
    if (typeof candidate !== 'string') return null;
    const trimmed = candidate.trim();
    if (trimmed.length < 4 || /[\x00-\x20\x7f-\uffff]/.test(trimmed)) return null;
    if (trimmed.startsWith('/')) {
        return new URL(trimmed, BASE_URL).href;
    }
    if (/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(trimmed)) {
        return trimmed;
    }
    return null;
}

function extractBalancedJson(html, markerName) {
    if (!html) return null;
    const marker = html.indexOf(markerName);
    if (marker < 0) return null;
    const start = html.indexOf('{', marker);
    if (start < 0) return null;

    let depth = 0;
    let inStr = false;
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
        if (ch === '"') {
            inStr = !inStr;
            continue;
        }
        if (inStr) continue;
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(html.slice(start, i + 1));
                } catch {
                    return null;
                }
            }
        }
    }
    return null;
}

function getHeight(stream) {
    const heights = (stream?.qualities || []).map(q => {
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
    const imdbId = await resolveImdbId(id, isTv, apiKey);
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

        const state = extractBalancedJson(html, 'window.__PA_PLAY__');
        if (!state || !state.ok) return null;

        const rawStreams = Array.isArray(state.streams) && state.streams.length
            ? state.streams
            : (state.item?.video_url ? [state.item] : []);

        if (!rawStreams.length) return null;

        const keyMatch = html.match(/window\.__PA_SEAL_KEY__\s*=\s*"([^"]+)"/);
        const siteKey = keyMatch ? keyMatch[1] : null;

        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        const seen = new Set();
        const candidates = rawStreams
            .map(item => {
                const sealed = item?.m3u8_url || item?.video_url;
                if (!sealed) return null;
                let decoded = decodeSealedUrl(sealed, siteKey);
                if (!normalizePlayableUrl(decoded) && siteKey) {
                    decoded = decodeSealedUrl(sealed);
                }
                const url = normalizePlayableUrl(decoded);
                const height = getHeight(item);
                const langs = (item.languages || []).map(l => l && l.name).filter(Boolean);
                const label = item.label || item.print_name || '';
                return { url, height, langs, label };
            })
            .filter(c => c && c.url && !seen.has(c.url) && seen.add(c.url))
            .sort((a, b) => b.height - a.height);

        const allUrls = candidates.map((c, idx) => {
            const langLabel = c.langs.length > 2
                ? 'Multi-Dub'
                : c.langs.length
                    ? c.langs.join(' / ')
                    : (c.label || `Server ${idx + 1}`);
            const quality = c.height >= 2160 ? '2160p' : c.height > 0 ? `${c.height}p` : 'Auto';

            return {
                url: c.url,
                server: `HDPlay4u - ${langLabel}`,
                quality,
                type: c.url.includes('.mpd') ? 'dash' : c.url.includes('.mp4') ? 'mp4' : 'hls',
                headers: playbackHeaders,
            };
        });

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}