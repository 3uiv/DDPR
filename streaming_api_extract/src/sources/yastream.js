import { fetchJson } from '../utils/helpers.js';

const BASE_URL = 'https://yastream.tamthai.de';

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;

    const path = isTv
        ? `/stream/series/tmdb:${id}:${s}:${e}.json`
        : `/stream/movie/tmdb:${id}.json`;

    const url = `${BASE_URL}${path}`;
    const res = await fetchJson(url).catch(() => null);
    if (!res || !Array.isArray(res.streams) || !res.streams.length) return null;

    const allUrls = res.streams.map(item => {
        if (!item.url) return null;
        return {
            url: item.url,
            server: `YaStream - ${item.name?.replace(/\n/g, ' ') || 'Server'}`,
            quality: 'Auto',
            type: item.url.includes('.m3u8') ? 'hls' : 'mp4',
            headers: item.behaviorHints?.proxyHeaders?.request || undefined,
            skipProxy: item.behaviorHints?.notWebReady === false,
        };
    }).filter(Boolean);

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}