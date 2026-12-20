import { fetchJson, formatStreamResult, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://stardusty.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    'User-Agent': UA,
    Accept: '*/*',
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function unwrapStreamUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
        const full = new URL(rawUrl, BASE_URL);
        if (full.pathname.includes('/api/hls-proxy') && full.searchParams.has('url')) {
            const target = full.searchParams.get('url');
            if (target && target.startsWith('http')) return target;
        }
        return full.href;
    } catch {
        return null;
    }
}

function inferQualityFromUrl(url) {
    const match = String(url || '').match(/\/(2160|1080|720|480|360)\//);
    return match ? `${match[1]}p` : 'Auto';
}

function extractQualityFromTrack(track) {
    try {
        const full = new URL(track.streamUrl, BASE_URL);
        const v = full.searchParams.get('v');
        if (v) {
            const decoded = JSON.parse(Buffer.from(v, 'base64').toString('utf8'));
            if (Array.isArray(decoded) && decoded.length > 0) {
                const maxHeight = Math.max(...decoded.map(item => Number(item?.height) || 0));
                if (maxHeight >= 2160) return '2160p';
                if (maxHeight > 0) return `${maxHeight}p`;
            }
        }
    } catch { }

    const label = String(track?.label || '');
    if (/4k|2160p/i.test(label)) return '2160p';
    if (/1080p/i.test(label)) return '1080p';
    if (/720p/i.test(label)) return '720p';
    if (/480p/i.test(label)) return '480p';
    return 'Auto';
}

function detectType(url) {
    if (url.includes('.mpd')) return 'dash';
    if (url.includes('.mp4')) return 'mp4';
    return 'hls';
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey);

    const baseParams = new URLSearchParams({
        type: isTv ? 'tv' : 'movie',
        tmdbId: String(id),
        season: isTv ? String(s) : '1',
        episode: isTv ? String(e) : '1',
        category: isTv ? (meta?.isAnime ? 'anime' : 'tv') : 'movie',
    });

    if (meta?.imdbId) baseParams.set('imdbId', String(meta.imdbId));
    if (meta?.title) baseParams.set('title', String(meta.title));

    const resolveParams = new URLSearchParams(baseParams);
    resolveParams.set('server', 'nitro');
    resolveParams.set('isLive', '');
    resolveParams.set('streamUrls', '');

    try {
        const [resolveRes, dubRes] = await Promise.allSettled([
            fetchJson(`${BASE_URL}/api/resolve-stream?${resolveParams.toString()}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(15000),
            }),
            fetchJson(`${BASE_URL}/api/dub-languages?${baseParams.toString()}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(15000),
            }),
        ]);

        const resolveData = resolveRes.status === 'fulfilled' ? resolveRes.value : null;
        const dubData = dubRes.status === 'fulfilled' ? dubRes.value : null;

        const allUrls = [];
        const seen = new Set();

        const addStream = (rawUrl, server, quality) => {
            const url = unwrapStreamUrl(rawUrl);
            if (!url || !url.startsWith('http') || seen.has(url)) return;
            seen.add(url);
            allUrls.push({
                url,
                server,
                quality: quality || 'Auto',
                type: detectType(url),
                headers: PLAYBACK_HEADERS,
            });
        };

        if (resolveData?.qualitySources && typeof resolveData.qualitySources === 'object') {
            const qualityOrder = ['2160', '1080', '720', '480', '360', 'auto'];
            for (const qKey of qualityOrder) {
                const rawUrl = resolveData.qualitySources[qKey];
                if (!rawUrl || typeof rawUrl !== 'string') continue;
                const qLabel = qKey === 'auto' ? 'Auto' : `${qKey}p`;
                addStream(rawUrl, `Stardusty - Nitro (${qLabel})`, qLabel);
            }
        }

        if (Array.isArray(resolveData?.streams)) {
            for (const rawUrl of resolveData.streams) {
                if (!rawUrl || typeof rawUrl !== 'string') continue;
                addStream(rawUrl, 'Stardusty - Nitro', inferQualityFromUrl(rawUrl));
            }
        }

        const allTracks = [
            ...(Array.isArray(resolveData?.dubTracks) ? resolveData.dubTracks : []),
            ...(Array.isArray(dubData?.dubTracks) ? dubData.dubTracks : []),
        ];

        for (const track of allTracks) {
            if (!track?.streamUrl) continue;
            const langLabel = track.languageName || track.lang || 'Unknown';
            const provLabel = track.provider || 'Direct';
            addStream(
                track.streamUrl,
                `Stardusty - ${provLabel} (${langLabel})`,
                extractQualityFromTrack(track)
            );
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}