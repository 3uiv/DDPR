import {
    cleanTitle,
    decodeHtml,
    fetchText,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    USER_AGENT,
} from '../utils/helpers.js';

const BASE_URL = 'https://animeheaven.me';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: `${BASE_URL}/`,
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function parseSearchResults(html) {
    if (!html) return [];
    const results = [];
    const seen = new Set();
    const re = /<a\b[^>]*href\s*=\s*['"]([^'"]*anime\.php\?[^'"]+)['"][^>]*>[\s\S]*?<div\b[^>]*class\s*=\s*['"][^'"]*\bfastname\b[^'"]*['"][^>]*>([\s\S]*?)<\/div>[\s\S]*?<\/a>/gi;
    let m;

    while ((m = re.exec(html)) !== null) {
        const rawHref = decodeHtml(m[1]).trim();
        const title = decodeHtml(m[2]).replace(/<[^>]+>/g, '').trim();
        if (!rawHref || !title) continue;
        const href = rawHref.startsWith('http')
            ? rawHref
            : `${BASE_URL}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
        if (seen.has(href)) continue;
        seen.add(href);
        results.push({ href, title });
    }

    return results;
}

function scoreCandidate(item, titles, isTv, seasonNum) {
    const candNorm = cleanTitle(item.title);
    if (!candNorm) return -1;

    let bestTitleScore = -1;
    for (const target of titles) {
        const targetNorm = cleanTitle(target);
        if (!targetNorm) continue;
        if (candNorm === targetNorm) bestTitleScore = Math.max(bestTitleScore, 100);
        else if (candNorm.startsWith(targetNorm) || targetNorm.startsWith(candNorm)) bestTitleScore = Math.max(bestTitleScore, 60);
        else if (candNorm.includes(targetNorm) || targetNorm.includes(candNorm)) bestTitleScore = Math.max(bestTitleScore, 30);
    }

    if (bestTitleScore < 0) return -1;

    let score = bestTitleScore;
    if (isTv && seasonNum > 1) {
        const sRe = new RegExp(`(?:season\\s*${seasonNum}|${seasonNum}(?:nd|rd|th)\\s*season|part\\s*${seasonNum})\\b`, 'i');
        if (sRe.test(item.title)) score += 50;
    } else if (isTv && seasonNum === 1) {
        if (/(?:season\s*[2-9]|\d+(?:nd|rd|th)\s*season|part\s*[2-9]|movie\s*\d*|ova|special)/i.test(item.title)) {
            score -= 35;
        }
    } else if (!isTv) {
        if (/\bmovie\b/i.test(item.title)) score += 25;
    }

    return score;
}

function parseEpisodes(html) {
    const cleanHtml = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
    const episodes = [];
    const re = /gate[ah]?\(\s*['"]([a-f0-9]{16,})['"]\s*\)[\s\S]*?class\s*=\s*['"][^'"]*\bwatch2\b[^'"]*['"][^>]*>\s*([^<\s]+)\s*</gi;
    let m;

    while ((m = re.exec(cleanHtml)) !== null) {
        const key = m[1].trim();
        const num = Number(m[2].trim());
        if (key && Number.isFinite(num)) {
            episodes.push({ key, num });
        }
    }

    return episodes;
}

function parseVideoSources(html) {
    const cleanHtml = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
    const videoMatch = cleanHtml.match(/<video\b[^>]*id\s*=\s*['"]vid['"][^>]*>([\s\S]*?)<\/video>/i);
    const block = videoMatch ? videoMatch[1] : cleanHtml;

    const allUrls = [];
    const seen = new Set();
    const re = /<source\b[^>]*src\s*=\s*['"](https?:\/\/[^'"]+)['"]/gi;
    let m;

    while ((m = re.exec(block)) !== null) {
        const streamUrl = decodeHtml(m[1]).trim();
        if (!streamUrl || streamUrl.includes('&bot') || seen.has(streamUrl)) continue;
        seen.add(streamUrl);

        let hostTag = 'Direct';
        try {
            const sub = new URL(streamUrl).hostname.split('.')[0];
            if (sub) hostTag = sub.toUpperCase();
        } catch { }

        allUrls.push({
            url: streamUrl,
            server: `AnimeHeaven - ${hostTag}`,
            quality: 'Auto',
            type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
            headers: PLAYBACK_HEADERS,
        });
    }

    return allUrls;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const seasonNum = isTv ? (parseInt(s, 10) || 1) : 1;
    const epNum = isTv ? (Number(e) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        if (!meta?.isAnime) return null;

        const titles = [...new Set([
            meta.title,
            meta.originalTitle,
            ...(meta.titles || []).filter(t => /[a-zA-Z]/.test(t)),
            ...(meta.titles || []),
        ].filter(Boolean))];
        if (!titles.length) return null;

        let best = null;
        let bestScore = -1;

        for (const query of titles.slice(0, 4)) {
            const searchHtml = await fetchText(`${BASE_URL}/fastsearch.php?xhr=1&s=${encodeURIComponent(query)}`, {
                headers: {
                    ...HEADERS,
                    'X-Requested-With': 'XMLHttpRequest',
                },
                signal: AbortSignal.timeout(8000),
            }).catch(() => '');

            const results = parseSearchResults(searchHtml);
            for (const item of results) {
                const sc = scoreCandidate(item, titles, isTv, seasonNum);
                if (sc > bestScore) {
                    bestScore = sc;
                    best = item;
                }
            }
            if (bestScore >= 100) break;
        }

        if (!best?.href) return null;

        const animeHtml = await fetchText(best.href, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!animeHtml) return null;

        const episodes = parseEpisodes(animeHtml);
        if (!episodes.length) return null;

        const epMatch = episodes.find(ep => ep.num === epNum);
        if (!epMatch?.key) return null;

        const gateHtml = await fetchText(`${BASE_URL}/gate.php`, {
            headers: {
                ...HEADERS,
                Referer: best.href,
                Cookie: `key=${epMatch.key}`,
            },
            signal: AbortSignal.timeout(10000),
        });
        if (!gateHtml) return null;

        const allUrls = parseVideoSources(gateHtml);
        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}