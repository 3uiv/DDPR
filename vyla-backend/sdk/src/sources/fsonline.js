import { fetchText, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const ORIGIN = 'https://www3.fsonline.app';
const AJAX_URL = `${ORIGIN}/wp-admin/admin-ajax.php`;
const HEADERS = {
    'User-Agent': USER_AGENT,
    Origin: ORIGIN,
    Referer: `${ORIGIN}/`,
};

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    if (!apiKey) return null;

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        if (!meta?.titles?.length) return null;

        const query = meta.titles[0] + (meta.year ? ` ${meta.year}` : '');
        const searchHtml = await fetchText(`${ORIGIN}/?s=${encodeURIComponent(query)}`, { headers: HEADERS });
        const typeFolder = isTv ? 'seriale' : 'film';
        const linkMatch = searchHtml.match(new RegExp(`href=["'](https?://www3\\.fsonline\\.app/${typeFolder}/([^"'/]+)/)["']`, 'i'));
        if (!linkMatch) return null;

        const targetPageUrl = isTv
            ? `${ORIGIN}/episoade/${linkMatch[2].replace(/-\d{4}$/, '')}-sezonul-${s}-episodul-${e}/`
            : linkMatch[1];

        const pageHtml = await fetchText(targetPageUrl, { headers: HEADERS });
        const movieId = (pageHtml.match(/movie-id=['"]([^'"]+)['"]/) || pageHtml.match(/movie-id=([^ >]+)/))?.[1];
        if (!movieId) return null;

        const ajaxHtml = await fetchText(AJAX_URL, {
            method: 'POST',
            headers: {
                ...HEADERS,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
                Referer: targetPageUrl,
            },
            body: `action=lazy_player&movieID=${movieId}`,
        });

        const allUrls = [];
        let idx = 0;
        while ((idx = ajaxHtml.indexOf('data-vs="', idx)) !== -1) {
            const embedStart = idx + 9;
            const embedEnd = ajaxHtml.indexOf('"', embedStart);
            const embedUrl = ajaxHtml.slice(embedStart, embedEnd);
            const spanStart = ajaxHtml.indexOf('<span>', embedEnd);
            const spanEnd = ajaxHtml.indexOf('</span>', spanStart);
            const serverLabel = ajaxHtml.slice(spanStart + 6, spanEnd).trim().toLowerCase();

            if (serverLabel.includes('filesun')) {
                try {
                    const rHtml = await fetchText(embedUrl, {
                        headers: { Referer: ORIGIN, 'User-Agent': USER_AGENT },
                    });
                    const m3u8Match = rHtml.match(/file:\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/) || rHtml.match(/["']?file["']?:\s*["'](https?:\/\/[^"']+)["']/);
                    if (m3u8Match) {
                        const streamUrl = m3u8Match[1].replace(/\\\//g, '/');
                        allUrls.push({
                            url: streamUrl,
                            server: 'FSOnline - FileSuN',
                            quality: 'Auto',
                            type: 'hls',
                            headers: {
                                Referer: embedUrl,
                                Origin: 'https://player.fsonline.app',
                                'User-Agent': USER_AGENT,
                            },
                        });
                    }
                } catch { }
            }
            idx = spanEnd;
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
    return stream?.allUrls ? [...new Set(stream.allUrls.map(u => u.server))] : [];
}