import { fetchJson, resolveImdbId, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://hdhub.thevolecitor.qzz.io';

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const type = isTv ? 'series' : 'movie';
    const apiKey = resolveTmdbKey(args, sdk);

    const imdb = await resolveImdbId(id, isTv, apiKey);
    if (!imdb) return null;

    const config = btoa(JSON.stringify({ torbox: 'unset', qualities: '2160p,1080p,720p', sort: 'desc', catalogs: 'featured,popular' }));
    const url = `${BASE_URL}/${config}/stream/${type}/${imdb}${isTv ? `:${s}:${e}` : ''}.json`;

    const res = await fetchJson(url).catch(() => null);
    if (!res || !Array.isArray(res.streams) || !res.streams.length) return null;

    const validStreams = res.streams.filter(st => {
        if (!st.url || !st.url.trim()) return false;
        const lower = st.url.toLowerCase();
        if (lower.includes('hubcloud') || lower.includes('pixeldrain.dev') || lower.endsWith('.zip')) return false;
        return true;
    });

    if (!validStreams.length) return null;

    const allUrls = validStreams.map(st => ({
        url: st.url,
        server: `HDHub - ${st.name || 'Server'}`,
        quality: 'Auto',
        type: st.url.includes('.m3u8') ? 'hls' : 'mp4',
        headers: st.behaviorHints?.proxyHeaders?.request || undefined,
        skipProxy: st.behaviorHints?.notWebReady === false,
    }));

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}