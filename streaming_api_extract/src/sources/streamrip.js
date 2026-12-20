import { USER_AGENT, fetchText } from '../utils/helpers.js';

const BASE_URL = 'https://streamrip.fun';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
};

function qualityWeight(q) {
    const s = String(q).toLowerCase();
    if (s.includes('4k') || s.includes('2160')) return 2160;
    const m = s.match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const targetUrl = isTv
        ? `${BASE_URL}/tv/${id}/${s}/${e}`
        : `${BASE_URL}/movie/${id}`;

    try {
        const html = await fetchText(targetUrl, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });

        if (!html || !html.includes('/get?t=')) return null;

        const allUrls = [];
        const seen = new Set();
        const linkRegex = /<a[^>]+href=["'](\/get\?t=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        let match;

        while ((match = linkRegex.exec(html)) !== null) {
            const rawHref = match[1];
            const inner = match[2];

            const fullUrl = rawHref.startsWith('http') ? rawHref : `${BASE_URL}${rawHref}`;
            if (seen.has(fullUrl)) continue;
            seen.add(fullUrl);

            const resMatch = inner.match(/font-extrabold[^>]*>([^<]+)<\/span>/i);
            const serverMatch = inner.match(/font-semibold[^>]*>([^<]+)<\/span>/i);
            const sizeMatch = inner.match(/(\d+(?:\.\d+)?\s*(?:GB|MB|KB)|Size unknown)/i);
            const langMatch = inner.match(/line-clamp-2[^>]*>([^<]+)<\/span>/i);

            const quality = resMatch ? resMatch[1].trim() : 'Auto';
            const serverName = serverMatch ? serverMatch[1].trim() : 'Streamrip';
            const size = sizeMatch ? sizeMatch[1].trim() : '';
            const lang = langMatch ? langMatch[1].trim() : '';

            let serverLabel = `Streamrip - ${serverName}`;
            if (quality && quality !== 'Auto') serverLabel += ` ${quality}`;
            if (lang) serverLabel += ` (${lang})`;
            if (size && size !== 'Size unknown') serverLabel += ` [${size}]`;

            allUrls.push({
                url: fullUrl,
                server: serverLabel,
                quality,
                type: 'mp4',
                headers: PLAYBACK_HEADERS,
            });
        }

        if (!allUrls.length) {
            const tokenRegex = /["'](\/get\?t=[a-zA-Z0-9_-]+)["']/g;
            let tokenMatch;
            while ((tokenMatch = tokenRegex.exec(html)) !== null) {
                const fullUrl = `${BASE_URL}${tokenMatch[1]}`;
                if (seen.has(fullUrl)) continue;
                seen.add(fullUrl);

                allUrls.push({
                    url: fullUrl,
                    server: 'Streamrip',
                    quality: 'Auto',
                    type: 'mp4',
                    headers: PLAYBACK_HEADERS,
                });
            }
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => qualityWeight(b.quality) - qualityWeight(a.quality));

        return {
            url: allUrls[0].url,
            headers: allUrls[0].headers,
            allUrls,
        };
    } catch {
        return null;
    }
}