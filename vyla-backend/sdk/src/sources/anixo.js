import { formatStreamResult, getTmdbMetadata, resolveTmdbKey, tmdbToAnilist, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://anixo.buzz';

function extractBalancedJson(html, markerRe) {
    if (!html) return null;
    const match = markerRe.exec(html);
    if (!match) return null;
    const start = html.indexOf('{', match.index + match[0].length);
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

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
    if (!meta?.isAnime) return null;

    const targetSeason = isTv ? parseInt(s, 10) || 1 : 1;
    const targetEpisode = isTv ? parseInt(e, 10) || 1 : 1;
    const anilistId = await tmdbToAnilist(id, isTv ? 'tv' : 'movie', targetSeason, meta.titles, meta.year);
    if (!anilistId) return null;

    const embedUrl = `${BASE_URL}/embed/ani/${encodeURIComponent(anilistId)}/${encodeURIComponent(targetEpisode)}`;

    try {
        const res = await fetch(embedUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: embedUrl,
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;

        const html = await res.text();
        const data = extractBalancedJson(html, /window\.__INITIAL_STREAM__\s*=\s*/i);
        if (!data || data.success === false || typeof data.streamUrl !== 'string' || !data.streamUrl.trim()) {
            return null;
        }

        const streamUrl = new URL(data.streamUrl.trim(), BASE_URL).href;
        if (!streamUrl.startsWith('http')) return null;

        const rawTracks = Array.isArray(data.subtitles)
            ? data.subtitles
            : Array.isArray(data.tracks)
                ? data.tracks
                : [];

        const subtitles = rawTracks
            .filter(t => t && (t.url || t.file))
            .map(t => ({
                url: new URL(String(t.url || t.file), BASE_URL).href,
                lang: t.lang || t.label || 'Unknown',
                label: t.label || t.lang || 'Unknown',
            }));

        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        return formatStreamResult([{
            url: streamUrl,
            server: 'Anixo',
            quality: data.quality || '1080p',
            type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
            headers: playbackHeaders,
            ...(subtitles.length ? { subtitles } : {}),
        }], playbackHeaders);
    } catch {
        return null;
    }
}