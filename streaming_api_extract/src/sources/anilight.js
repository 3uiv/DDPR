import {
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    tmdbToAnilist,
} from '../utils/helpers.js';

const BASE_URL = 'https://anilight.live';
const API_BASE = 'https://api.anilight.live/api';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

let sessionToken = null;
let sessionExpiresAt = 0;

function normalizeTitle(str) {
    return String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function extractTitleVariants(title) {
    if (!title || typeof title !== 'string') return [];
    const results = [];
    const clean = title.trim();

    const stripped = clean
        .replace(/\s*[-–—:]\s*\d+(?:st|nd|rd|th)?\s*(?:&|\+)?\s*\d*(?:st|nd|rd|th)?\s*(?:stage|cour|part|season).*$/i, '')
        .replace(/\s*[-–—:]\s*part\s+[ivx\d]+.*$/i, '')
        .replace(/\s*[-–—:]\s*season\s+\d+.*$/i, '')
        .replace(/\s*\(\d{4}\)$/, '')
        .trim();

    const candidatesToCheck = [stripped, clean].filter(Boolean);
    for (const str of candidatesToCheck) {
        const parts = str.split(/[:–—]/).map(p => p.trim()).filter(Boolean);
        if (parts.length > 1) {
            const subtitle = parts[parts.length - 1];
            const main = parts[0];
            if (subtitle.length > 2) results.push(subtitle);
            results.push(`${main}: ${subtitle}`);
            results.push(`${main} ${subtitle}`);
        }
    }

    if (stripped) results.push(stripped);
    results.push(clean);

    return [...new Set(results.filter(Boolean))];
}

function formatQualityLabel(raw) {
    if (!raw) return '1080p';
    const str = String(raw).toLowerCase();
    if (str.includes('2160') || str.includes('4k')) return '4K';
    if (str.includes('1440') || str.includes('2k')) return '1440p';
    if (str.includes('1080')) return '1080p';
    if (str.includes('720')) return '720p';
    if (str.includes('480')) return '480p';
    if (str.includes('360')) return '360p';
    return String(raw);
}

async function ensureSession(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && sessionToken && sessionExpiresAt > now + 30000) {
        return sessionToken;
    }

    try {
        const res = await fetch(`${API_BASE}/sources/verify`, {
            method: 'POST',
            headers: {
                'User-Agent': UA,
                Referer: `${BASE_URL}/`,
                'Content-Type': 'application/json',
                Accept: 'application/json, text/plain, */*',
            },
            body: JSON.stringify({ token: 'direct' }),
            signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
            const data = await res.json();
            if (data && typeof data.sessionToken === 'string' && data.sessionToken) {
                sessionToken = data.sessionToken;
                sessionExpiresAt = data.expiresAt ? new Date(data.expiresAt).getTime() : now + 3600000;
                return sessionToken;
            }
        }
    } catch { }

    return sessionToken;
}

async function searchTitles(query) {
    try {
        const params = new URLSearchParams({ q: query, hideAdult: 'true' });
        const res = await fetch(`${API_BASE}/search?${params.toString()}`, {
            headers: {
                'User-Agent': UA,
                Referer: `${BASE_URL}/`,
                Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) return [];
        const list = await res.json();
        return Array.isArray(list) ? list.filter(item => item && !item.isAdult) : [];
    } catch {
        return [];
    }
}

async function fetchSources(animeId, episode, language, useBackup = false) {
    const params = new URLSearchParams({
        id: String(animeId),
        episode: String(episode),
        language,
    });
    if (useBackup) params.set('backup', 'true');
    const url = `${API_BASE}/sources?${params.toString()}`;

    for (const forceRefresh of [false, true]) {
        const token = await ensureSession(forceRefresh);
        if (!token) break;

        try {
            const res = await fetch(url, {
                headers: {
                    'User-Agent': UA,
                    Referer: `${BASE_URL}/`,
                    'x-source-session': token,
                    Accept: 'application/json, text/plain, */*',
                },
                signal: AbortSignal.timeout(5000),
            });

            if (res.status === 401 || res.status === 403) continue;
            if (!res.ok) return null;
            return await res.json();
        } catch {
            if (!forceRefresh) continue;
        }
    }

    return null;
}

async function resolveStreamUrl(token) {
    const balancerUrl = `${API_BASE}/lb/e/${token}`;
    try {
        const res = await fetch(balancerUrl, {
            method: 'GET',
            headers: {
                'User-Agent': UA,
                Referer: `${BASE_URL}/`,
            },
            redirect: 'manual',
            signal: AbortSignal.timeout(4000),
        });

        const location = (res?.headers?.get('location') || '').trim();
        if (/^https?:\/\//i.test(location)) {
            return location;
        }
        return balancerUrl;
    } catch {
        return balancerUrl;
    }
}

function scoreCandidate(media, tmdbId, anilistId, targetTitles, targetYear, isTv) {
    if (anilistId && media.anilistId && Number(media.anilistId) === Number(anilistId)) {
        return 100;
    }
    if (tmdbId && media.tmdb?.id && Number(media.tmdb.id) === Number(tmdbId)) {
        return 90;
    }

    const candidateTitles = [
        media.title?.english,
        media.title?.romaji,
        media.title?.native,
        media.tmdb?.title,
    ].filter(Boolean).map(normalizeTitle);

    const normTargets = targetTitles.filter(Boolean).map(normalizeTitle);

    let titleScore = 0;
    for (const cTitle of candidateTitles) {
        for (const tTitle of normTargets) {
            if (!cTitle || !tTitle) continue;
            if (cTitle === tTitle) titleScore = Math.max(titleScore, 40);
            else if (cTitle.startsWith(tTitle) || tTitle.startsWith(cTitle)) titleScore = Math.max(titleScore, 25);
            else if (cTitle.includes(tTitle) || tTitle.includes(cTitle)) titleScore = Math.max(titleScore, 15);
        }
    }

    if (titleScore === 0) return 0;
    let score = titleScore;

    if (targetYear && media.seasonYear) {
        const diff = Math.abs(Number(media.seasonYear) - Number(targetYear));
        if (diff === 0) score += 10;
        else if (diff === 1) score += 4;
        else score -= 6;
    }

    if (!isTv) {
        score += media.format === 'MOVIE' ? 10 : -10;
    } else {
        score += media.format === 'MOVIE' ? -10 : 5;
    }

    return score;
}

async function resolveSourceList(sourcesList, audioType) {
    const labelTag = audioType === 'dub' ? 'DUB ENG' : 'SUB JPN';
    const resolved = await Promise.all(
        (sourcesList || []).map(async (src) => {
            const rawTokens = Array.isArray(src.url) ? src.url : [src.url];
            const token = rawTokens.find(t => typeof t === 'string' && t.trim());
            if (!token) return null;
            const streamUrl = await resolveStreamUrl(token.trim());
            if (!streamUrl) return null;
            const quality = formatQualityLabel(src.quality);
            return {
                url: streamUrl,
                server: `AniLight - ${labelTag} (${quality})`,
                quality,
                type: streamUrl.includes('.m3u8') ? 'hls' : (streamUrl.includes('.mpd') ? 'dash' : 'mp4'),
                audio: audioType,
                headers: {
                    'User-Agent': UA,
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                },
            };
        })
    );
    return resolved.filter(Boolean);
}

export async function getStream(args) {
    const { id, s, e, sdk, audio } = args || {};
    const isTv = s != null && e != null;
    const targetEpisode = isTv ? (parseInt(e, 10) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        if (!meta?.isAnime) return null;

        const orderedTitles = [
            meta.title,
            meta.originalTitle,
            ...(meta.titles || []).filter(t => /[a-zA-Z]/.test(t)),
            ...(meta.titles || []),
        ].filter(Boolean);
        const titles = [...new Set(orderedTitles)];
        if (!titles.length) return null;

        const queryCandidates = new Set();
        for (const t of titles) {
            for (const v of extractTitleVariants(t)) {
                queryCandidates.add(v);
            }
        }

        const searchQueries = [...queryCandidates].filter(q => q && q.trim().length > 1).slice(0, 4);
        if (!searchQueries.length) return null;

        const [anilistId, searchResults] = await Promise.all([
            tmdbToAnilist(id, isTv ? 'tv' : 'movie', s, titles, meta.year),
            Promise.all(searchQueries.map(q => searchTitles(q))),
        ]);

        const candidatesMap = new Map();
        for (const batch of searchResults) {
            for (const item of batch) {
                if (item?.id != null && !candidatesMap.has(item.id)) {
                    candidatesMap.set(item.id, item);
                }
            }
        }
        if (!candidatesMap.size) return null;

        const ranked = [...candidatesMap.values()]
            .map(media => ({
                media,
                score: scoreCandidate(media, id, anilistId, titles, meta.year, isTv),
            }))
            .filter(c => c.score >= 15)
            .sort((a, b) => b.score - a.score);

        if (!ranked.length) return null;

        const animeId = ranked[0].media.id;

        const [subData, dubData] = await Promise.all([
            fetchSources(animeId, targetEpisode, 'sub', false),
            fetchSources(animeId, targetEpisode, 'dub', false),
        ]);

        let [subResolved, dubResolved] = await Promise.all([
            resolveSourceList(subData?.sources, 'sub'),
            resolveSourceList(dubData?.sources, 'dub'),
        ]);

        if (!subResolved.length && !dubResolved.length) {
            const [backupSub, backupDub] = await Promise.all([
                fetchSources(animeId, targetEpisode, 'sub', true),
                fetchSources(animeId, targetEpisode, 'dub', true),
            ]);
            [subResolved, dubResolved] = await Promise.all([
                resolveSourceList(backupSub?.sources, 'sub'),
                resolveSourceList(backupDub?.sources, 'dub'),
            ]);
        }

        const combined = audio === 'dub'
            ? [...dubResolved, ...subResolved]
            : [...subResolved, ...dubResolved];

        const seenUrls = new Set();
        const streams = [];
        for (const item of combined) {
            if (!item?.url || seenUrls.has(item.url)) continue;
            seenUrls.add(item.url);
            streams.push(item);
        }

        return formatStreamResult(streams);
    } catch {
        return null;
    }
}