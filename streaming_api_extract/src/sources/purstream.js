import { fetchJson, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const DOMAIN = 'https://purstream.ad';
const API_BASE = 'https://api.purstream.ad/api/v1';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    Referer: `${DOMAIN}/`,
    Origin: DOMAIN,
    'X-Requested-With': 'XMLHttpRequest',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-site',
};

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        if (!meta?.titles?.length) return null;

        const title = meta.titles[0];
        const searchUrl = `${API_BASE}/search-bar/search/${encodeURIComponent(title)}`;

        const searchData = await fetchJson(searchUrl, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });

        const items = searchData?.data?.items?.movies?.items || [];
        const lowerTitle = title.toLowerCase();

        let match = items.find(item =>
            item.type === type &&
            item.title?.toLowerCase() === lowerTitle &&
            (!meta.year || item.release_date?.startsWith(String(meta.year)))
        );

        if (!match) {
            match = items.find(item => item.type === type);
        }

        if (!match?.id) return null;

        const streamUrl = isTv
            ? `${API_BASE}/stream/${match.id}/episode?season=${s}&episode=${e}`
            : `${API_BASE}/stream/${match.id}`;

        const json = await fetchJson(streamUrl, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });

        const sources = json?.data?.items?.sources;
        if (json?.type !== 'success' || !Array.isArray(sources) || !sources.length) return null;

        const chosen = sources.find(src => src.stream_url);
        if (!chosen?.stream_url) return null;

        const streamHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${DOMAIN}/`,
        };

        const allUrls = [{
            url: chosen.stream_url,
            headers: streamHeaders,
            server: 'purstream',
            quality: chosen.source_name || 'Auto',
            type: chosen.format || 'hls',
            skipProxy: true,
        }];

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