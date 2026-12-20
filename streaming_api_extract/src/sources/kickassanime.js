import { fetchJson, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://kaa.lt';
const HLS_BASE = 'https://hls.krussdomi.com/manifest';
const HEADERS = { 'User-Agent': USER_AGENT, Accept: 'application/json' };

async function kaaSearch(query) {
    const res = await fetchJson(`${BASE_URL}/api/fsearch`, {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ page: 1, query }),
    }).catch(() => null);
    return Array.isArray(res?.result) ? res.result : [];
}

async function kaaShowInfo(showSlug) {
    return fetchJson(`${BASE_URL}/api/show/${showSlug}`, { headers: HEADERS }).catch(() => null);
}

async function kaaEpisodePage(showSlug, ep) {
    return fetchJson(`${BASE_URL}/api/show/${showSlug}/episodes?ep=${ep}&lang=ja-JP`, { headers: HEADERS }).catch(() => null);
}

async function kaaAllEpisodes(showSlug) {
    const first = await kaaEpisodePage(showSlug, 1);
    if (!first) return [];
    const pages = Array.isArray(first.pages) ? first.pages : [];
    const all = Array.isArray(first.result) ? [...first.result] : [];

    if (pages.length > 1) {
        const rest = await Promise.all(
            pages.slice(1).map(async pg => {
                const startEp = pg.eps?.[0];
                if (!startEp) return [];
                const d = await kaaEpisodePage(showSlug, startEp);
                return Array.isArray(d?.result) ? d.result : [];
            })
        );
        for (const batch of rest) all.push(...batch);
    }

    return all;
}

async function kaaEpisodeServers(showSlug, fullEpSlug) {
    return fetchJson(`${BASE_URL}/api/show/${showSlug}/episode/${fullEpSlug}`, { headers: HEADERS }).catch(() => null);
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const epNum = e ? Number(e) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        const titles = meta?.titles || [];
        if (!titles.length) return null;

        let showSlug = null;
        for (const title of titles) {
            const results = await kaaSearch(title);
            if (results.length) {
                showSlug = results[0].slug;
                break;
            }
        }

        if (!showSlug) return null;

        const showInfo = await kaaShowInfo(showSlug);
        let fullEpSlug = null;

        if (showInfo?.type === 'movie') {
            const m = (showInfo.watch_uri || '').match(/\/(ep-(\d+)-([a-f0-9]+))$/i);
            if (m) fullEpSlug = m[1];
        } else {
            const episodes = await kaaAllEpisodes(showSlug);
            const epItem = episodes.find(item => item.episode_number === epNum);
            if (epItem) fullEpSlug = `ep-${epItem.episode_number}-${epItem.slug}`;
        }

        if (!fullEpSlug) return null;

        const episodeData = await kaaEpisodeServers(showSlug, fullEpSlug);
        const servers = Array.isArray(episodeData?.servers) ? episodeData.servers : [];

        const allUrls = [];
        for (const srv of servers) {
            if (!srv.src) continue;
            const m = srv.src.match(/[?&]id=([^&]+)/);
            if (m) {
                allUrls.push({
                    url: `${HLS_BASE}/${m[1]}/master.m3u8`,
                    server: `KickAssAnime (${srv.name || 'Server'})`,
                    quality: 'Auto',
                    type: 'hls',
                    headers: HEADERS,
                });
            }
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

export async function getSources(args) {
    const stream = await getStream(args);
    return stream?.allUrls ? [...new Set(stream.allUrls.map(u => u.server))] : ['KickAssAnime'];
}