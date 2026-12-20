import { fetchJson, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://lime.sarl';

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const imdbId = await resolveImdbId(id, isTv, apiKey);
    if (!imdbId) return null;

    const mediaId = isTv ? `tv-${imdbId}` : `movie-${imdbId}`;
    const headers = {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
        Referer: `${BASE_URL}/watch/${mediaId}`,
    };

    try {
        const sources = await fetchJson(`${BASE_URL}/api/sources?brand=lime`, {
            headers,
            signal: AbortSignal.timeout(8000),
        });

        if (!Array.isArray(sources) || !sources.length) return null;

        const activeProviders = sources.filter(p => p?.id && p.online !== false);
        if (!activeProviders.length) return null;

        const query = isTv
            ? `id=${encodeURIComponent(mediaId)}&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}`
            : `id=${encodeURIComponent(mediaId)}`;

        const responses = await Promise.allSettled(
            activeProviders.map(async provider => {
                const res = await fetchJson(`${BASE_URL}/api/sources/${encodeURIComponent(provider.id)}/resolve?${query}`, {
                    headers,
                    signal: AbortSignal.timeout(15000),
                });
                return { provider, res };
            })
        );

        const allUrls = [];
        const seen = new Set();

        for (const r of responses) {
            if (r.status !== 'fulfilled' || !r.value?.res) continue;
            const { provider, res } = r.value;
            const stream = res?.stream;
            const streamUrl = stream?.url;

            if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http') || seen.has(streamUrl)) {
                continue;
            }
            seen.add(streamUrl);

            allUrls.push({
                url: streamUrl,
                server: `Lime - ${provider.name || provider.id}`,
                quality: stream.quality || 'Auto',
                type: stream.type || (streamUrl.includes('.m3u8') ? 'hls' : 'mp4'),
                headers: PLAYBACK_HEADERS,
            });
        }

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