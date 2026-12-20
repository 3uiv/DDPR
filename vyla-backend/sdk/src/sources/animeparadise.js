import {
    cleanTitle,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    USER_AGENT,
} from '../utils/helpers.js';

const API_BASE = 'https://api.animeparadise.moe';
const STREAM_BASE = 'https://stream.animeparadise.moe/m3u8';
const SITE_URL = 'https://animeparadise.moe';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Origin: SITE_URL,
    Referer: `${SITE_URL}/`,
    Accept: 'application/json',
};

const STREAM_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${SITE_URL}/`,
};

async function apSearch(query) {
    try {
        const res = await fetch(`${API_BASE}/search?q=${encodeURIComponent(query)}&limit=20`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data?.data) ? data.data : [];
    } catch {
        return [];
    }
}

async function apEpisodes(animeId) {
    try {
        const res = await fetch(`${API_BASE}/anime/${animeId}/episode`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data?.data) ? data.data : [];
    } catch {
        return [];
    }
}

async function apEpisode(uid, animeId) {
    try {
        const res = await fetch(`${API_BASE}/ep/${uid}?origin=${animeId}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        const data = await res.json();
        return data?.data?.episode || null;
    } catch {
        return null;
    }
}

function candidateTitles(item) {
    const titles = [item?.title];
    const alt = item?.alternativeTitle;
    if (alt) {
        titles.push(alt.english, alt.romaji, alt.native);
    }
    return titles.filter(Boolean);
}

function scoreCandidate(item, titles, isTv, seasonNum, seasonYear, year, epCount) {
    const candTitles = candidateTitles(item);
    const candNorms = candTitles.map(t => cleanTitle(t)).filter(Boolean);
    if (!candNorms.length) return -1;

    let bestTitleScore = -1;
    for (const target of titles) {
        const targetNorm = cleanTitle(target);
        if (!targetNorm) continue;
        for (const cn of candNorms) {
            if (cn === targetNorm) bestTitleScore = Math.max(bestTitleScore, 100);
            else if (cn.startsWith(targetNorm) || targetNorm.startsWith(cn)) bestTitleScore = Math.max(bestTitleScore, 60);
            else if (cn.includes(targetNorm) || targetNorm.includes(cn)) bestTitleScore = Math.max(bestTitleScore, 30);
        }
    }
    if (bestTitleScore < 0) return -1;

    let score = bestTitleScore;
    const joined = candTitles.join(' ');
    const eps = Number(item?.episodes) || 0;

    if (isTv) {
        if (eps > 1) score += 15;
        else score -= 10;
    } else {
        if (eps === 1) score += 25;
        else score -= 30;
    }

    if (seasonNum > 1) {
        const sRe = new RegExp(`(?:season\\s*${seasonNum}|${seasonNum}(?:nd|rd|th)\\s*season|part\\s*${seasonNum}|cour\\s*${seasonNum})\\b`, 'i');
        if (sRe.test(joined)) score += 60;
        else score -= 20;
    } else if (isTv) {
        if (/(?:season\s*[2-9]|\d+(?:nd|rd|th)\s*season|part\s*[2-9]|cour\s*[2-9])/i.test(joined)) {
            score -= 35;
        }
    }

    const seasonYearRaw = item?.animeSeason?.year;
    const startYearRaw = item?.startDate ? parseInt(String(item.startDate).slice(0, 4), 10) : null;
    const candYear = Number.isFinite(Number(seasonYearRaw)) ? Number(seasonYearRaw) : (Number.isFinite(startYearRaw) ? startYearRaw : null);
    const refYear = seasonYear || year;
    if (candYear && refYear) {
        const diff = Math.abs(candYear - refYear);
        if (diff === 0) score += 15;
        else if (diff === 1) score += 8;
        else if (diff > 3) score -= 15;
    }

    if (isTv && epCount && eps > 0) {
        const diff = Math.abs(eps - epCount);
        if (diff <= Math.max(2, epCount * 0.1)) score += 10;
        else if (diff > epCount * 0.5) score -= 15;
    }

    return score;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const epNum = isTv ? (Number(e) || 1) : 1;
    const seasonNum = isTv ? (Number(s) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        if (!meta?.isAnime) return null;
        const titles = meta.titles?.length ? meta.titles : (meta.title ? [meta.title] : []);
        if (!titles.length) return null;

        const season = isTv ? meta.seasons?.[seasonNum - 1] : null;
        const seasonYear = season?.air_date ? parseInt(String(season.air_date).slice(0, 4), 10) || null : null;
        const epCount = season?.episode_count || null;

        let best = null;
        let bestScore = -1;

        for (const title of titles.slice(0, 4)) {
            const results = await apSearch(title);
            for (const item of results) {
                const sc = scoreCandidate(item, titles, isTv, seasonNum, seasonYear, meta.year, epCount);
                if (sc > bestScore) {
                    bestScore = sc;
                    best = item;
                }
            }
            if (bestScore >= 130) break;
        }

        if (!best?._id) return null;

        const episodes = await apEpisodes(best._id);
        if (!episodes.length) return null;

        const ep = episodes.find(item => {
            const n = Number(item?.number);
            return Number.isFinite(n) && n === epNum;
        }) || (!isTv ? episodes[0] : null);
        if (!ep?.uid) return null;

        const detail = await apEpisode(ep.uid, best._id);
        const streamLink = detail?.streamLink;
        if (typeof streamLink !== 'string' || !streamLink) return null;

        const subtitles = Array.isArray(detail?.subData)
            ? detail.subData
                .filter(sub => typeof sub?.src === 'string' && sub.src.startsWith('http'))
                .map(sub => ({
                    url: sub.src,
                    lang: (sub.label || 'unknown').toLowerCase(),
                    label: sub.label || 'Unknown',
                }))
            : undefined;

        return formatStreamResult([{
            url: `${STREAM_BASE}?url=${encodeURIComponent(streamLink)}`,
            server: 'AnimeParadise',
            quality: 'Auto',
            type: 'hls',
            headers: STREAM_HEADERS,
            ...(subtitles?.length ? { subtitles } : {}),
        }]);
    } catch {
        return null;
    }
}

export async function getSources(args) {
    const stream = await getStream(args);
    return stream?.allUrls ? [...new Set(stream.allUrls.map(u => u.server))] : ['AnimeParadise'];
}
