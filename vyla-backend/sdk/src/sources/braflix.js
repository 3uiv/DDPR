import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://braflix.dev';

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Origin: BASE_URL,
    Referer: `${BASE_URL}/`,
};

function detectStreamType(file, url) {
    const playback = String(file?.playback || '').toLowerCase();
    const mime = String(file?.mime || '').toLowerCase();
    if (playback === 'hls' || mime.includes('mpegurl') || url.includes('.m3u8')) return 'hls';
    if (playback === 'dash' || mime.includes('dash') || url.includes('.mpd')) return 'dash';
    if (playback === 'mp4' || mime.includes('mp4') || url.includes('.mp4')) return 'mp4';
    return 'hls';
}

export async function getStream(args) {
    const { id, s, e, config } = args || {};
    const idNum = parseInt(id, 10);
    if (!idNum) return null;

    const isTv = s != null && e != null;
    const targetSeason = isTv ? (s || 1) : 1;
    const targetEpisode = isTv ? (e || 1) : 1;

    const path = isTv
        ? `/api/play/tv/${idNum}/${targetSeason}/${targetEpisode}`
        : `/api/play/movie/${idNum}`;

    const referer = isTv
        ? `${BASE_URL}/embed/tv/${idNum}/${targetSeason}/${targetEpisode}`
        : `${BASE_URL}/embed/movie/${idNum}`;

    const timeoutMs = config?.timeout ? Math.min(config.timeout - 2000, 22000) : 20000;

    try {
        const res = await fetch(`${BASE_URL}${path}?async=1&wait=1`, {
            headers: {
                Origin: BASE_URL,
                Referer: referer,
                'User-Agent': USER_AGENT,
                Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return null;

        const data = await res.json().catch(() => null);
        if (!data) return null;
        if (data.status && data.status !== 'ready' && !data.file?.stream) return null;

        const payload = data.result || data;
        const file = payload?.file;
        const rawStreamPath = file?.stream || file?.playlist;
        if (!rawStreamPath || typeof rawStreamPath !== 'string') return null;

        const fullStreamUrl = rawStreamPath.startsWith('http')
            ? rawStreamPath
            : `${BASE_URL}${rawStreamPath.startsWith('/') ? '' : '/'}${rawStreamPath}`;

        const qualityRaw = payload.source?.quality ? String(payload.source.quality) : '';
        const qualityParts = qualityRaw.split(',').map(q => q.trim()).filter(Boolean);
        const maxQ = qualityParts.reduce((acc, curr) => {
            const num = parseInt(curr, 10);
            return num > acc ? num : acc;
        }, 0);

        const quality = maxQ > 0 ? `${maxQ}p` : 'Auto';
        const streamType = detectStreamType(file, fullStreamUrl);
        const qualitySummary = qualityParts.length > 0
            ? qualityParts.map(q => (/^\d+$/.test(q) ? `${q}p` : q)).join('/')
            : streamType.toUpperCase();

        const allUrls = [{
            url: fullStreamUrl,
            server: `Braflix - ${streamType.toUpperCase()} (${qualitySummary})`,
            quality,
            type: streamType,
            headers: PLAYBACK_HEADERS,
        }];

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}