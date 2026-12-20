import { USER_AGENT, fetchJson } from '../utils/helpers.js';

const BASE_URL = 'https://www.chillflix.pw';
const VAPLAYER_ORIGIN = 'https://nextgencloudfabric.com';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    Origin: BASE_URL,
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

const FAST_PROVIDERS = ['novahd', 'cinesu', 'filesun', 'notorrent'];

function qualityWeight(q) {
    const s = String(q || '').toLowerCase();
    if (s.includes('4k') || s.includes('2160') || s.includes('uhd')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080') || s.includes('fhd')) return 1080;
    if (s.includes('720') || s.includes('hd')) return 720;
    if (s.includes('480') || s.includes('sd')) return 480;
    const m = s.match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
}

function isDecoy(url) {
    return /\/hm-decoy\/|\/promo\//i.test(url);
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const timeout = args?.config?.timeout || 25000;

    const referer = isTv
        ? `${BASE_URL}/embed/tv/${id}/${s}/${e}?autoplay=true&watchparty=false&title=false&parent_origin=https%3A%2F%2Fwww.chillflix.lol`
        : `${BASE_URL}/embed/movie/${id}?autoplay=true&watchparty=false&title=false&parent_origin=https%3A%2F%2Fwww.chillflix.lol`;

    const requestHeaders = {
        ...HEADERS,
        Referer: referer,
    };

    const baseParams = new URLSearchParams({
        type,
        tmdbId: String(id),
    });

    if (isTv) {
        baseParams.set('season', String(s));
        baseParams.set('episode', String(e));
    }

    const tasks = [
        async () => {
            const data = await fetchJson(`${BASE_URL}/api/cinepro/sources?${baseParams.toString()}`, {
                headers: requestHeaders,
                signal: AbortSignal.timeout(timeout),
            });
            return { type: 'cinepro', data };
        },

        async () => {
            const data = await fetchJson(`${BASE_URL}/api/playback/vaplayer-resolve?${baseParams.toString()}`, {
                headers: requestHeaders,
                signal: AbortSignal.timeout(12000),
            });
            return { type: 'vaplayer', data };
        },

        async () => {
            const data = await fetchJson(`${BASE_URL}/api/4k/resolve?${baseParams.toString()}`, {
                headers: requestHeaders,
                signal: AbortSignal.timeout(12000),
            });
            return { type: '4k', data };
        },

        ...FAST_PROVIDERS.map(prov => async () => {
            const params = new URLSearchParams(baseParams);
            params.set('provider', prov);
            const data = await fetchJson(`${BASE_URL}/api/cinepro/sources?${params.toString()}`, {
                headers: requestHeaders,
                signal: AbortSignal.timeout(timeout),
            });
            return { type: 'cinepro', data };
        }),
    ];

    const results = await Promise.allSettled(tasks.map(t => t().catch(() => null)));
    const allUrls = [];
    const seen = new Set();

    for (const res of results) {
        if (res.status !== 'fulfilled' || !res.value?.data) continue;
        const { type: resType, data } = res.value;

        if (resType === 'cinepro') {
            const sources = Array.isArray(data.sources) ? data.sources : [];
            for (const item of sources) {
                if (!item?.url) continue;

                let streamUrl = item.url;
                if (streamUrl.startsWith('/')) {
                    streamUrl = `${BASE_URL}${streamUrl}`;
                }

                if (!streamUrl.startsWith('http') || seen.has(streamUrl) || isDecoy(streamUrl)) continue;
                seen.add(streamUrl);

                const providerName = item.provider?.name || item.provider?.id || 'Direct';
                let quality = item.quality ? String(item.quality).trim() : 'Auto';
                if (/^\d+$/.test(quality)) quality = `${quality}p`;

                const lang = item.audioTracks?.[0]?.language || item.audioTracks?.[0]?.label;
                const langLabel = lang && !/original/i.test(lang) ? ` (${lang})` : '';

                allUrls.push({
                    url: streamUrl,
                    server: `ChillFlix - ${providerName} ${quality}${langLabel}`,
                    quality,
                    type: item.type || (streamUrl.includes('.m3u8') ? 'hls' : 'mp4'),
                    headers: PLAYBACK_HEADERS,
                });
            }
        } else if (resType === 'vaplayer') {
            const streams = Array.isArray(data.streams)
                ? data.streams
                : (Array.isArray(data.urls) ? data.urls : []);

            for (const rawUrl of streams) {
                const streamUrl = String(rawUrl || '').trim();
                if (!streamUrl.startsWith('http') || seen.has(streamUrl) || isDecoy(streamUrl)) continue;
                seen.add(streamUrl);

                allUrls.push({
                    url: streamUrl,
                    server: 'ChillFlix - VAPlayer',
                    quality: 'Auto',
                    type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
                    headers: {
                        'User-Agent': USER_AGENT,
                        Referer: data.referer || `${VAPLAYER_ORIGIN}/`,
                        Origin: VAPLAYER_ORIGIN,
                    },
                });
            }
        } else if (resType === '4k') {
            const streams = Array.isArray(data.streams) ? data.streams : [];
            for (const item of streams) {
                const streamUrl = String(item?.url || '').trim();
                if (!streamUrl.startsWith('http') || seen.has(streamUrl) || isDecoy(streamUrl)) continue;
                seen.add(streamUrl);

                const quality = item.quality || '4K';
                allUrls.push({
                    url: streamUrl,
                    server: `ChillFlix - 4K (${quality})`,
                    quality,
                    type: item.type || (streamUrl.includes('.m3u8') ? 'hls' : 'mp4'),
                    headers: PLAYBACK_HEADERS,
                });
            }
        }
    }

    if (!allUrls.length) return null;

    allUrls.sort((a, b) => qualityWeight(b.quality) - qualityWeight(a.quality));

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}