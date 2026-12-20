import { formatStreamResult, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://toonix.bond';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

function slugify(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/[\u2018\u2019'`]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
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

function qualityWeight(label) {
    const clean = String(label || '').toUpperCase();
    if (clean.includes('4K') || clean.includes('2160')) return 5;
    if (clean.includes('1440')) return 4;
    if (clean.includes('1080')) return 3;
    if (clean.includes('720')) return 2;
    if (clean.includes('480')) return 1;
    return 0;
}

function normalizeQuality(label) {
    const clean = String(label || '').toUpperCase();
    if (clean.includes('4K') || clean.includes('2160')) return '4K';
    if (clean.includes('1440')) return '1440p';
    if (clean.includes('1080')) return '1080p';
    if (clean.includes('720')) return '720p';
    if (clean.includes('480')) return '480p';
    return label || 'Auto';
}

async function resolveWatchPage(slug, season, episode) {
    const watchUrl = `${BASE_URL}/show/${slug}/${season}/${episode}`;
    try {
        const res = await fetch(watchUrl, {
            headers: {
                'User-Agent': UA,
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return null;
        const html = await res.text();

        let hydraxEndpoint = (html.match(/\/api\/hydrax\/[a-zA-Z0-9_\-\.\?=&]+/i) || [])[0];

        if (!hydraxEndpoint) {
            const episodeId = (html.match(/hydrax\/(\d{4,10})/) || html.match(/["']episode[Ii]d["']\s*[:=]\s*["']?(\d{4,10})/) || [])[1];
            const pair = html.match(/["']ms["']\s*:\s*(\d{13})\s*,\s*["']token["']\s*:\s*["']([A-Za-z0-9\-_]{43})["']/);
            const accessToken = (html.match(/(\d{10,20}\.[A-Za-z0-9\-_]{40,50})/) || [])[1] || (pair && `${pair[1]}.${pair[2]}`);
            if (episodeId && accessToken) {
                hydraxEndpoint = `/api/hydrax/${episodeId}?t=${encodeURIComponent(accessToken)}`;
            }
        }

        return hydraxEndpoint ? { watchUrl, hydraxEndpoint } : null;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    if (!isTv) return null;

    const season = parseInt(s, 10) || 1;
    const episode = parseInt(e, 10) || 1;

    try {
        const meta = await getTmdbMetadata(id, true, resolveTmdbKey(args, sdk));
        if (!meta?.isAnime) return null;

        const queryCandidates = new Set();
        for (const t of meta.titles || []) {
            for (const v of extractTitleVariants(t)) {
                queryCandidates.add(v);
            }
        }

        const slugs = [...new Set([...queryCandidates].map(slugify).filter(Boolean))].slice(0, 6);
        if (!slugs.length) return null;

        const probeResults = await Promise.all(
            slugs.map(slug => resolveWatchPage(slug, season, episode))
        );
        const pageData = probeResults.find(Boolean);
        if (!pageData) return null;

        const apiRes = await fetch(`${BASE_URL}${pageData.hydraxEndpoint}`, {
            headers: {
                'User-Agent': UA,
                Referer: pageData.watchUrl,
                Accept: 'application/json, */*',
            },
            signal: AbortSignal.timeout(5000),
        });
        if (!apiRes.ok) return null;

        const payload = await apiRes.json();
        if (!payload || payload.error || !Array.isArray(payload.qualities)) return null;

        const qualities = payload.qualities
            .filter(entry => entry && entry.src)
            .sort((a, b) => qualityWeight(b.label) - qualityWeight(a.label));

        const seenUrls = new Set();
        const streams = [];

        for (const entry of qualities) {
            if (seenUrls.has(entry.src)) continue;
            seenUrls.add(entry.src);

            const quality = normalizeQuality(entry.label);
            const lower = entry.src.toLowerCase();
            streams.push({
                url: entry.src,
                server: `Toonix - ${quality}`,
                quality,
                type: lower.includes('.m3u8') ? 'hls' : (lower.includes('.mpd') ? 'dash' : 'mp4'),
                headers: {
                    'User-Agent': UA,
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                },
            });
        }

        return formatStreamResult(streams);
    } catch {
        return null;
    }
}