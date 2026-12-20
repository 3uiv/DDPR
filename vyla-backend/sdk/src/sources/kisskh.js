import { cleanTitle, fetchJson, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const ENC_API = 'https://enc-dec.app/api';
const BASE_URL = 'https://kisskh.do';

const HEADERS = { 'User-Agent': USER_AGENT, Accept: 'application/json' };

async function encKey(episodeId, type) {
    try {
        const data = await fetchJson(`${ENC_API}/enc-kisskh?text=${episodeId}&type=${type}`, { signal: AbortSignal.timeout(6000) });
        return data?.status === 200 ? data.result : null;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        if (!meta?.titles?.length) return null;

        let drama = null;
        let bestScore = -1;
        const searchTitles = meta.titles.length > 1 ? [...meta.titles].reverse() : meta.titles;

        for (const title of searchTitles) {
            const results = await fetchJson(`${BASE_URL}/api/DramaList/Search?q=${encodeURIComponent(title)}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(6000),
            }).catch(() => []);

            const targetClean = cleanTitle(title);
            for (const item of results) {
                const parts = (item.title || '').split(/\s*-\s*/).map(cleanTitle);
                let score = 0;
                if (parts.some(p => p === targetClean)) score += 5;
                else if (parts.some(p => p.includes(targetClean) || targetClean.includes(p))) score += 3;
                else continue;
                if (score > bestScore) {
                    bestScore = score;
                    drama = item;
                }
            }
            if (drama && bestScore >= 5) break;
        }

        if (!drama) return null;

        const detail = await fetchJson(`${BASE_URL}/api/DramaList/Drama/${drama.id}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(8000),
        });

        const episodeId = detail?.episodes?.find(ep => Math.floor(ep.number) === Number(e || 1))?.id;
        if (!episodeId) return null;

        const vidKey = await encKey(episodeId, 'vid');
        if (!vidKey) return null;

        const videoData = await fetchJson(`${BASE_URL}/api/DramaList/Episode/${episodeId}.png?err=false&ts=&time=&kkey=${vidKey}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!videoData?.Video) return null;

        const streamUrl = videoData.Video;
        const allUrls = [{
            url: streamUrl,
            type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
            server: 'KissKH',
            quality: 'Auto',
            headers: HEADERS,
            skipProxy: false,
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