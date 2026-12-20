import crypto from 'node:crypto';
import { decodeHtml, formatStreamResult, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://netmirror.gold';
const SEARCH_API = 'https://api2.imdb4.shop/api/search2';
const DETAIL_API = 'https://api2.imdb3.shop/api';
const PLAYER_HOSTS = [
    'https://webvp.watch21.shop',
    'https://bet.watch22.shop',
    'https://limit.watch22.shop',
];
const HMAC_SECRET = 'net###@@sss';
const CDN_REFERER = 'https://mzfi.me/';
const CDN_ORIGIN = 'https://mzfi.me';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

function signId(targetId, timestamp) {
    return crypto
        .createHmac('sha256', HMAC_SECRET)
        .update(`${targetId}:${timestamp}`)
        .digest('hex');
}

function encodeSearchQuery(query) {
    return encodeURIComponent(String(query || '').trim())
        .replace(/%20/g, '+')
        .replace(/%2F/g, '--slash--');
}

function isEpisodeAvailable(seasons, seasonNum, episodeNum) {
    if (!Array.isArray(seasons) || seasons.length === 0) return true;
    const sObj = seasons.find(s => Number(s.se) === seasonNum);
    if (!sObj) return false;
    if (sObj.allEp && typeof sObj.allEp === 'string' && sObj.allEp.trim()) {
        const eps = sObj.allEp.split(',').map(n => Number(n.trim())).filter(n => !Number.isNaN(n));
        if (eps.length > 0 && !eps.includes(episodeNum)) return false;
    } else if (Number(sObj.ep) > 0 && episodeNum > Number(sObj.ep)) {
        return false;
    }
    return true;
}

function scoreSearchResults(results, title, year, mediaType, seasonNum) {
    const targetNorm = title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!targetNorm) return [];

    return results
        .filter(r => r && r.media_type === mediaType)
        .map(item => {
            const rawTitle = decodeHtml(item.title).trim();
            const bracketMatches = rawTitle.match(/\[([^\]]+)\]/g) || [];
            const hasNonEnglishDub = bracketMatches.some(b => !/\[english\]/i.test(b));
            const hasEnglishTag = bracketMatches.some(b => /\[english\]/i.test(b));

            const baseTitle = rawTitle
                .replace(/\[[^\]]*\]/g, ' ')
                .replace(/\bS\d+(?:\s*-\s*S?\d+)?\b/gi, ' ')
                .replace(/\bSeason\s+\d+\b/gi, ' ')
                .trim();
            const baseNorm = baseTitle.toLowerCase().replace(/[^a-z0-9]/g, '');

            let score = 0;
            if (baseNorm === targetNorm) score += 1000;
            else if (baseNorm.startsWith(targetNorm) || targetNorm.startsWith(baseNorm)) score += 400;
            else if (baseNorm.includes(targetNorm)) score += 200;
            else return null;

            if (!hasNonEnglishDub) score += 500;
            if (hasEnglishTag) score += 50;

            if (mediaType === 'tv') {
                const sMatch = rawTitle.match(/\bS(\d+)(?:\s*-\s*S?(\d+))?\b/i);
                if (sMatch) {
                    const minS = Number(sMatch[1]);
                    const maxS = Number(sMatch[2] || sMatch[1]);
                    if (seasonNum >= minS && seasonNum <= maxS) {
                        score += 200 + Math.min(maxS, 20);
                    } else {
                        score -= 300;
                    }
                }
                if (year && Number(item.release_date) >= Number(year)) score += 100;
            } else if (year) {
                const itemYear = Number(item.release_date);
                if (itemYear === Number(year)) score += 300;
                else if (Math.abs(itemYear - Number(year)) <= 1) score += 150;
            }

            return { item, score, hasNonEnglishDub };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);
}

function parseWatchboxHtml(html) {
    const sources = [];
    const seenUrls = new Set();

    const pushSource = (url, quality) => {
        if (!url || !url.startsWith('http') || url.includes('notfound') || seenUrls.has(url)) return;
        seenUrls.add(url);
        const qNormalized = String(quality || '1080p').trim().toLowerCase();
        const isM3U8 = url.includes('.m3u8');
        sources.push({
            url,
            quality: qNormalized,
            server: `NetMirror (${qNormalized.toUpperCase()})`,
            type: isM3U8 ? 'hls' : 'mp4',
            headers: {
                'User-Agent': USER_AGENT,
                Referer: CDN_REFERER,
                Origin: CDN_ORIGIN,
            },
        });
    };

    const qBlockMatch = html.match(/name:\s*'quality_new'[\s\S]*?selector:\s*\[([\s\S]*?)\],\s*async\s+onSelect/);
    if (qBlockMatch) {
        const itemMatches = qBlockMatch[1].match(/\{[^{}]*\}/g) || [];
        for (const itemStr of itemMatches) {
            const qMatch = itemStr.match(/html:\s*'([^']+)'/);
            const uMatch = itemStr.match(/url:\s*'([^']+)'/);
            if (uMatch && uMatch[1]) {
                pushSource(uMatch[1].trim(), qMatch ? qMatch[1] : '1080p');
            }
        }
    }

    if (sources.length === 0) {
        const vidMatch = html.match(/const\s+vid_url2\s*=\s*'([^']+)'/);
        if (vidMatch && vidMatch[1]) {
            pushSource(vidMatch[1].trim(), '1080p');
        }
    }

    sources.sort((a, b) => (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0));
    return sources;
}

async function fetchCandidateDetails(candidate, tmdbId, mediaType, sNum, eNum) {
    try {
        const headers = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };
        const res = await fetch(`${DETAIL_API}/${mediaType}/${candidate.item.id}`, {
            headers,
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        const data1 = await res.json();
        let det = data1?.results?.[0];
        if (det && det.ttl && !det.subjectid) {
            const res2 = await fetch(`${DETAIL_API}/${mediaType}/${candidate.item.id}?ttl=${encodeURIComponent(det.ttl)}`, {
                headers,
                signal: AbortSignal.timeout(5000),
            });
            if (res2.ok) {
                const data2 = await res2.json();
                det = data2?.results?.[0] || det;
            }
        }
        if (!det || (!det.subjectid && !Array.isArray(det.embed_json))) return null;

        if (mediaType === 'tv' && !isEpisodeAvailable(det.season, sNum, eNum)) {
            return null;
        }

        let detailScore = candidate.score;
        if (det.tm_id) {
            if (String(det.tm_id) === String(tmdbId)) detailScore += 2000;
            else detailScore -= 1500;
        }

        return { det, detailScore, hasNonEnglishDub: candidate.hasNonEnglishDub };
    } catch {
        return null;
    }
}

async function fetchPlayerForCandidate(det, title, year, sNum, eNum) {
    const ts = Math.floor(Date.now() / 1000);
    const sigTarget = det.tm_id || det.id;
    const sig = signId(sigTarget, ts);
    const cleanTitle = decodeHtml(det.title || title).trim();
    const na = Buffer.from(cleanTitle, 'utf8').toString('base64');
    const relYear = det.release_date ? (det.release_date.split(',')[1] || det.release_date).trim() : (year || '');

    const embedEntry = (Array.isArray(det.embed_json) ? det.embed_json : [])
        .find(item => Number(item.se) === sNum && Number(item.ep) === eNum);

    const paths = [];
    if (embedEntry && embedEntry.url && embedEntry.name) {
        paths.push(
            `/play/${encodeURIComponent(embedEntry.name)}.php?url=${encodeURIComponent(embedEntry.url)}&size=${encodeURIComponent(embedEntry.size || '')}&se=${embedEntry.se}&ep=${embedEntry.ep}&name=${encodeURIComponent(embedEntry.name)}&year=${encodeURIComponent(relYear)}&na=${encodeURIComponent(na)}&tm_id=${det.tm_id || ''}&ts=${ts}&sig=${sig}&nid=${det.id}&exten=true&tv=&token=`
        );
    }
    if (det.subjectid) {
        paths.push(
            `/play/watchbox.php?id=${encodeURIComponent(det.subjectid)}&se=${sNum}&ep=${eNum}&dp=${encodeURIComponent(det.dp || '')}&na=${encodeURIComponent(na)}&year=${encodeURIComponent(relYear)}&tm_id=${det.tm_id || ''}&ts=${ts}&sig=${sig}&nid=${det.id}&exten=true&tv=&token=&warp=false`
        );
    }

    for (const path of paths) {
        for (const host of PLAYER_HOSTS) {
            try {
                const res = await fetch(`${host}${path}`, {
                    headers: {
                        'User-Agent': USER_AGENT,
                        Referer: `${BASE_URL}/`,
                    },
                    signal: AbortSignal.timeout(6000),
                });
                if (!res.ok) continue;
                const html = await res.text();
                if (html.length > 0) {
                    const sources = parseWatchboxHtml(html);
                    if (sources.length > 0) return sources;
                }
            } catch { }
        }
    }

    return null;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const mediaType = isTv ? 'tv' : 'movie';
    const sNum = isTv ? (Number(s) || 1) : 0;
    const eNum = isTv ? (Number(e) || 1) : 0;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        const title = meta?.title;
        const year = meta?.year || null;
        if (!title) return null;

        const searchRes = await fetch(`${SEARCH_API}/${encodeSearchQuery(title)}?page=0`, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${BASE_URL}/`,
                Origin: BASE_URL,
            },
            signal: AbortSignal.timeout(6000),
        });
        if (!searchRes.ok) return null;
        const searchData = await searchRes.json();

        const rawResults = Array.isArray(searchData?.results) ? searchData.results : [];
        const scored = scoreSearchResults(rawResults, title, year, mediaType, sNum);
        if (!scored.length) return null;

        const detailResults = await Promise.all(
            scored.slice(0, 3).map(cand => fetchCandidateDetails(cand, id, mediaType, sNum, eNum))
        );
        const validDetails = detailResults
            .filter(Boolean)
            .sort((a, b) => b.detailScore - a.detailScore);

        if (!validDetails.length) return null;

        let bestSources = null;
        for (const cand of validDetails.slice(0, 2)) {
            const sources = await fetchPlayerForCandidate(cand.det, title, year, sNum, eNum);
            if (!sources || sources.length === 0) continue;

            const bestRank = parseInt(sources[0].quality, 10) || 0;
            const prevRank = bestSources ? (parseInt(bestSources[0].quality, 10) || 0) : -1;
            if (!bestSources || bestRank > prevRank) {
                bestSources = sources;
            }
            if (bestRank >= 1080) break;
            if (validDetails[1]?.hasNonEnglishDub) break;
        }

        return formatStreamResult(bestSources);
    } catch {
        return null;
    }
}