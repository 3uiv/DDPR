import { fetchJson, resolveImdbId, resolveTmdbKey } from '../utils/helpers.js';

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const manifest = sdk?.penguManifest || null;

    if (!apiKey || !manifest || !manifest.endsWith('manifest.json')) return null;
    const baseUrl = manifest.split('/manifest.json')[0];
    if (!baseUrl) return null;

    try {
        const imdbId = await resolveImdbId(id, isTv, apiKey);
        if (!imdbId) return null;

        const path = isTv
            ? `/stream/series/${imdbId}:${s}:${e}.json`
            : `/stream/movie/${imdbId}.json`;

        const res = await fetchJson(`${baseUrl}${path}`);
        if (!res?.streams?.length) return null;

        const allUrls = res.streams.map(stream => {
            if (!stream.url) return null;
            const headers = stream.behaviorHints?.proxyHeaders?.request || {};
            return {
                url: stream.url,
                server: `Pengu - ${stream.name || 'Server'}`,
                quality: 'Auto',
                type: stream.url.includes('.m3u8') ? 'hls' : 'mp4',
                headers: Object.keys(headers).length > 0 ? headers : undefined,
                skipProxy: stream.behaviorHints?.notWebReady === false,
            };
        }).filter(Boolean);

        if (!allUrls.length) return null;

        return {
            url: allUrls[0].url,
            headers: allUrls[0].headers,
            allUrls,
        };
    } catch {
        return null;
    }
}