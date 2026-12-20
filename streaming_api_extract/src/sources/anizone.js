import { USER_AGENT, fetchText, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://anizone.to';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

const PLAYBACK_HEADERS = {
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function decodeJsonArgument(raw) {
    if (!raw) return null;
    const marker = '\x01U\x01';
    let value = String(raw).replace(/\\\\u([0-9a-fA-F]{4})/g, `${marker}$1`);
    value = value.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    value = value.replace(/\x01U\x01([0-9a-fA-F]{4})/g, '\\u$1');
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function parseJsonNamedArg(html, name) {
    const pattern = new RegExp(`${name}\\s*:\\s*JSON\\.parse\\('((?:[^'\\\\]|\\\\.)*)'\\)`, 'i');
    const match = String(html || '').match(pattern);
    return decodeJsonArgument(match?.[1]);
}

function parsePlayerData(html) {
    const match = String(html || '').match(/vidstackPlayer\s*\(\s*JSON\.parse\('((?:[^'\\]|\\.)*)'\)\s*\)/i);
    return decodeJsonArgument(match?.[1]);
}

function cleanTitle(t) {
    return String(t || '')
        .toLowerCase()
        .replace(/\s*[-–—:]\s*\d+(?:st|nd|rd|th)?\s*(?:&|\+)?\s*\d*(?:st|nd|rd|th)?\s*(?:stage|cour|part|season).*$/i, '')
        .replace(/\s*[-–—:]\s*part\s+[ivx\d]+.*$/i, '')
        .replace(/\s*[-–—:]\s*season\s+\d+.*$/i, '')
        .replace(/\s*\(\d{4}\)$/, '')
        .replace(/[^a-z0-9]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

async function resolveHlsVariants(masterUrl, headers) {
    try {
        const text = await fetchText(masterUrl, {
            headers,
            signal: AbortSignal.timeout(4000),
        });
        if (!text || !text.includes('#EXTM3U') || !text.includes('#EXT-X-STREAM-INF')) {
            return null;
        }

        const baseUrl = masterUrl.substring(0, masterUrl.lastIndexOf('/') + 1);
        const lines = text.split('\n').map(l => l.trim());
        const variants = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.startsWith('#EXT-X-STREAM-INF:')) {
                let quality = 'Auto';
                const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
                if (resMatch) quality = `${resMatch[1]}p`;

                const nextLine = lines[i + 1];
                if (nextLine && !nextLine.startsWith('#')) {
                    const fullUrl = nextLine.startsWith('http') ? nextLine : `${baseUrl}${nextLine}`;
                    variants.push({ url: fullUrl, quality });
                }
            }
        }

        return variants.length ? variants : null;
    } catch {
        return null;
    }
}

function parseQualityNumber(q) {
    const m = String(q).match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey);
    if (!meta?.isAnime) return null;

    const targetEpisode = isTv ? (parseInt(e, 10) || 1) : 1;
    const titles = Array.isArray(meta.titles) && meta.titles.length > 0
        ? meta.titles
        : [meta.title || String(id)];

    try {
        const allFoundItems = [];
        const seenSlugs = new Set();

        for (const title of titles.slice(0, 4)) {
            const searchHtml = await fetchText(`${BASE_URL}/anime?search=${encodeURIComponent(title)}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(8000),
            });

            const items = parseJsonNamedArg(searchHtml, 'items');
            if (Array.isArray(items)) {
                for (const item of items) {
                    if (item?.slug && !seenSlugs.has(item.slug)) {
                        seenSlugs.add(item.slug);
                        allFoundItems.push(item);
                    }
                }
            }
            if (allFoundItems.length >= 3) break;
        }

        if (!allFoundItems.length) return null;

        const cleanTargets = titles.map(cleanTitle).filter(Boolean);
        let matched = null;

        for (const item of allFoundItems) {
            const itemTitles = [item.main_title, ...Object.values(item.title_list || {})]
                .map(cleanTitle)
                .filter(Boolean);

            const hasExact = cleanTargets.some(ct => itemTitles.some(it => it === ct));
            if (hasExact) {
                matched = item;
                break;
            }
        }

        if (!matched) matched = allFoundItems[0];
        if (!matched?.slug) return null;

        const watchUrl = `${BASE_URL}/anime/${matched.slug}/${targetEpisode}`;
        const watchHtml = await fetchText(watchUrl, {
            headers: HEADERS,
            signal: AbortSignal.timeout(8000),
        });

        const player = parsePlayerData(watchHtml);
        const masterUrl = player?.src ? String(player.src).replace(/\\+\//g, '/') : null;
        if (!masterUrl || !masterUrl.startsWith('http')) return null;

        const allUrls = [];
        const seen = new Set();

        if (masterUrl.includes('.m3u8')) {
            const variants = await resolveHlsVariants(masterUrl, PLAYBACK_HEADERS);
            if (variants && variants.length) {
                for (const v of variants) {
                    if (seen.has(v.url)) continue;
                    seen.add(v.url);

                    allUrls.push({
                        url: v.url,
                        server: `AniZone (${v.quality})`,
                        quality: v.quality,
                        type: 'hls',
                        headers: PLAYBACK_HEADERS,
                    });
                }
            }
        }

        if (!seen.has(masterUrl)) {
            seen.add(masterUrl);
            allUrls.push({
                url: masterUrl,
                server: 'AniZone',
                quality: 'Auto',
                type: masterUrl.includes('.m3u8') ? 'hls' : 'mp4',
                headers: PLAYBACK_HEADERS,
            });
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => parseQualityNumber(b.quality) - parseQualityNumber(a.quality));

        return {
            url: allUrls[0].url,
            headers: allUrls[0].headers,
            allUrls,
        };
    } catch {
        return null;
    }
}