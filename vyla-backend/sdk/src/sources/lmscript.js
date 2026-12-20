import { fetchJson, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://lmscript.xyz';
const REFERER = 'https://lookmovie2.to/';

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    if (isTv) return null;

    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        const titles = meta?.titles || [];
        if (!titles.length) return null;

        let movie = null;
        for (const title of titles) {
            const url = `${BASE_URL}/v1/movies?filters[q]=${encodeURIComponent(title)}&expand=streams`;
            const data = await fetchJson(url).catch(() => null);
            if (!data) continue;

            const found = data.items?.find(item => {
                const tmdbPrefixMatch = `${item.tmdb_prefix}` === `${id}`;
                const tmdbIdMatch = `${item.tmdb_id}` === `${id}`;
                const titleMatch = item.title?.toLowerCase() === title.toLowerCase();
                return tmdbPrefixMatch || tmdbIdMatch || titleMatch;
            });

            if (found) {
                movie = found;
                break;
            }
        }

        if (!movie) return null;

        const streams = movie.streams || {};
        const sourceOrder = ['1080p', '720p', '480p', '360p'];
        const sortedStreams = Object.keys(streams).sort((a, b) => {
            const idxA = sourceOrder.indexOf(a);
            const idxB = sourceOrder.indexOf(b);
            if (idxA !== -1 && idxB !== -1) return idxA - idxB;
            if (idxA !== -1) return -1;
            if (idxB !== -1) return 1;
            return 0;
        });

        const headers = {
            Referer: REFERER,
            'User-Agent': USER_AGENT,
        };

        const allUrls = sortedStreams.map(res => ({
            url: streams[res],
            quality: res,
            server: `LookMovie - ${res}`,
            type: streams[res].includes('.m3u8') ? 'hls' : 'mp4',
            headers,
        }));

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