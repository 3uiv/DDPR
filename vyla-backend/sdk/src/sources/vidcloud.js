import { formatStreamResult, getTmdbMetadata, resolveTmdbKey, tmdbToAnilist, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://vidcloud.sbs';

function decodeVidcloudPayload(payload) {
    if (!payload) return null;
    if (typeof payload === 'object' && !payload.encrypted) return payload;
    const encoded = typeof payload === 'object' ? payload.data : payload;
    if (typeof encoded !== 'string' || !encoded) return null;
    try {
        const raw = Buffer.from(encoded, 'base64url');
        const out = Buffer.allocUnsafe(raw.length);
        for (let i = 0; i < raw.length; i++) {
            out[i] = raw[i] ^ ((77 + (i % 23)) & 255);
        }
        const parsed = JSON.parse(out.toString('utf8'));
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, audio, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
    if (!meta?.isAnime) return null;

    const targetSeason = isTv ? parseInt(s, 10) || 1 : 1;
    const targetEpisode = isTv ? parseInt(e, 10) || 1 : 1;
    const anilistId = await tmdbToAnilist(id, isTv ? 'tv' : 'movie', targetSeason, meta.titles, meta.year);
    if (!anilistId) return null;

    const targetAudio = audio === 'dub' ? 'dub' : 'sub';
    const embedUrl = `${BASE_URL}/embed/ani/${encodeURIComponent(anilistId)}/${encodeURIComponent(targetEpisode)}/${targetAudio}`;
    const sourceId = `${anilistId}-${targetEpisode}-1-${targetAudio}`;
    const apiUrl = `${BASE_URL}/embed-2/v3/e-1/getSources?id=${encodeURIComponent(sourceId)}`;

    try {
        const res = await fetch(apiUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: embedUrl,
                Origin: BASE_URL,
                Accept: 'application/json, */*',
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;

        const rawJson = await res.json().catch(() => null);
        const data = decodeVidcloudPayload(rawJson);
        const sources = Array.isArray(data?.sources) ? data.sources : [];
        if (!sources.length) return null;

        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        const rawTracks = Array.isArray(data.tracks) ? data.tracks : [];
        const subtitles = rawTracks
            .filter(t => t && (t.file || t.url) && (!t.kind || t.kind === 'captions' || t.kind === 'subtitles'))
            .map(t => ({
                url: new URL(String(t.file || t.url), BASE_URL).href,
                lang: t.label || t.lang || 'Unknown',
                label: t.label || t.lang || 'Unknown',
            }));

        const streams = sources
            .filter(src => src && (src.file || src.url))
            .map(src => {
                const streamUrl = String(src.file || src.url).trim();
                if (!streamUrl.startsWith('http')) return null;
                return {
                    url: streamUrl,
                    server: src.label ? `VidCloud - ${src.label}` : 'VidCloud',
                    quality: src.quality || '1080p',
                    type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
                    headers: playbackHeaders,
                    ...(subtitles.length ? { subtitles } : {}),
                };
            })
            .filter(Boolean);

        return formatStreamResult(streams, playbackHeaders);
    } catch {
        return null;
    }
}