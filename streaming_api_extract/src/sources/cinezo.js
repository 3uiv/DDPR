import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const CINEZO_SOURCES = ['sadie', 'berlin', 'jennifer', 'anne', 'zendaya', 'scarlet'];

function getQualityWeight(quality) {
    const s = String(quality || '').toLowerCase();
    if (s === 'auto' || s === 'master') return 5000;
    if (s.includes('2160') || s.includes('4k')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080') || s.includes('1920x1080')) return 1080;
    if (s.includes('720') || s.includes('1280x720')) return 720;
    if (s.includes('480') || s.includes('854x480')) return 480;
    if (s.includes('360') || s.includes('640x360')) return 360;
    const m = s.match(/(\d+)p?/);
    if (m) return parseInt(m[1], 10);
    return 1;
}

async function fetchPunkflix(id, isTv, s, e) {
    const url = isTv
        ? `https://punkflix.net/tv/${id}/${s}/${e}.json`
        : `https://punkflix.net/movie/${id}.json`;

    try {
        const res = await fetch(url, {
            headers: {
                Accept: 'application/json, text/plain, */*',
                'User-Agent': USER_AGENT,
                Referer: isTv
                    ? `https://player.cinezo.live/embed/tv/${id}/${s}/${e}`
                    : `https://player.cinezo.live/embed/movie/${id}`,
                Origin: 'https://player.cinezo.live',
            },
            signal: AbortSignal.timeout(8000),
        });

        if (!res.ok) return null;
        const data = await res.json();
        const streamUrl = data?.stream?.hls || data?.stream?.original;
        if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http')) return null;

        const qual = data?.quality?.resolution || '1080p';

        return [{
            url: streamUrl,
            server: 'Cinezo - PunkFlix',
            quality: qual.includes('x') ? `${qual.split('x')[1]}p` : qual,
            type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
            headers: {
                Referer: 'https://player.cinezo.live/',
                Origin: 'https://player.cinezo.live',
            },
            ...(data?.subtitles ? { subtitles: data.subtitles } : {}),
        }];
    } catch {
        return null;
    }
}

async function fetchFlikhub(source, id, isTv, s, e) {
    const url = isTv
        ? `https://proxy1.flikhub.net/tv?id=${id}&season=${s}&episode=${e}&s=${s}&e=${e}&mode=json&sources=${source}&hevc=1`
        : `https://proxy1.flikhub.net/movie?id=${id}&mode=json&sources=${source}&hevc=1`;

    try {
        const res = await fetch(url, {
            headers: {
                Accept: 'application/json, text/plain, */*',
                'User-Agent': USER_AGENT,
                Referer: isTv
                    ? `https://player.cinezo.live/embed/tv/${id}/${s}/${e}`
                    : `https://player.cinezo.live/embed/movie/${id}`,
                Origin: 'https://player.cinezo.live',
            },
            signal: AbortSignal.timeout(8000),
        });

        if (!res.ok) return null;
        const data = await res.json();
        const srcObj = data?.source;
        if (!srcObj) return null;

        const label = srcObj.label || srcObj.source || source;
        const out = [];

        if (Array.isArray(srcObj.qualities) && srcObj.qualities.length) {
            for (const q of srcObj.qualities) {
                if (q?.url && typeof q.url === 'string' && q.url.startsWith('http')) {
                    out.push({
                        url: q.url,
                        server: `Cinezo - ${label} (${q.quality || 'Auto'})`,
                        quality: q.quality || 'Auto',
                        type: q.type || (q.url.includes('.m3u8') ? 'hls' : 'mp4'),
                        headers: {
                            Referer: 'https://player.cinezo.live/',
                            Origin: 'https://player.cinezo.live',
                        },
                        ...(data.subtitles ? { subtitles: data.subtitles } : {}),
                    });
                }
            }
        }

        if (!out.length && srcObj.url && typeof srcObj.url === 'string' && srcObj.url.startsWith('http')) {
            out.push({
                url: srcObj.url,
                server: `Cinezo - ${label}`,
                quality: 'Auto',
                type: srcObj.type || (srcObj.url.includes('.m3u8') ? 'hls' : 'mp4'),
                headers: {
                    Referer: 'https://player.cinezo.live/',
                    Origin: 'https://player.cinezo.live',
                },
                ...(data.subtitles ? { subtitles: data.subtitles } : {}),
            });
        }

        return out;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;

    const punkflixPromise = fetchPunkflix(id, isTv, s, e);
    const flikhubPromises = CINEZO_SOURCES.map(source => fetchFlikhub(source, id, isTv, s, e));

    const settled = await Promise.allSettled([punkflixPromise, ...flikhubPromises]);
    const streams = [];

    for (const item of settled) {
        if (item.status === 'fulfilled' && Array.isArray(item.value)) {
            streams.push(...item.value);
        }
    }

    if (!streams.length) return null;

    streams.sort((a, b) => getQualityWeight(b.quality) - getQualityWeight(a.quality));

    return formatStreamResult(streams);
}