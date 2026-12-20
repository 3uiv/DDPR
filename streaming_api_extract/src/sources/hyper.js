import { fetchJson } from '../utils/helpers.js';

const BASE_URL = 'https://hyper.stravo.site';
const DEFAULT_ORIGIN = 'https://mzfi.me';

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;

    const path = isTv
        ? `/local/stream/series/tmdb:${id}:${s}:${e}.json`
        : `/local/stream/movie/tmdb:${id}.json`;

    const url = `${BASE_URL}${path}`;
    const res = await fetchJson(url).catch(() => null);
    if (!res || !Array.isArray(res.streams)) return null;

    const validStreams = res.streams.filter(item => {
        if (!item.url || item.externalUrl) return false;
        if (typeof item.title === 'string' && item.title.includes('🔒')) return false;
        return true;
    });

    if (!validStreams.length) return null;

    const allUrls = validStreams.map(item => ({
        url: item.url,
        server: `Hyper - ${item.title?.replace(/[^\x20-\x7E]+/g, '').trim() || 'Server'}`,
        quality: 'Auto',
        type: item.url.includes('.m3u8') ? 'hls' : 'mp4',
        headers: item.behaviorHints?.proxyHeaders?.request || {
            Referer: `${DEFAULT_ORIGIN}/`,
            Accept: '*/*',
        },
        skipProxy: item.behaviorHints?.notWebReady === false,
    }));

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}