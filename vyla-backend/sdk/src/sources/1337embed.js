import { fetchJson, formatStreamResult, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://1337embed.wtf';

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function resolveAbsoluteUrl(url) {
    if (!url || typeof url !== 'string') return '';
    return url.startsWith('http')
        ? url
        : `${BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

function qualityRank(q) {
    const s = String(q || '').toLowerCase();
    if (s.includes('4k') || s.includes('2160')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080')) return 1080;
    if (s.includes('720')) return 720;
    if (s.includes('480')) return 480;
    if (s.includes('360')) return 360;
    return parseInt(s, 10) || 0;
}

function detectType(url, isM3U8) {
    if (isM3U8 === true || url.includes('.m3u8') || url.includes('/api/cinema/cynis/playlist') || url.includes('/api/stream/proxy')) {
        return 'hls';
    }
    if (url.includes('.mpd')) return 'dash';
    if (isM3U8 === false || url.includes('.mp4')) return 'mp4';
    return 'hls';
}

export async function getStream(args) {
    const { id, s, e, audio, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const imdbId = apiKey ? await resolveImdbId(id, isTv, apiKey).catch(() => '') : '';

    const params = new URLSearchParams({
        type: isTv ? 'series' : 'movie',
        ...(isTv ? { s: String(s), e: String(e) } : {}),
        ...(imdbId ? { imdb: imdbId } : {}),
        audio: audio === 'dub' ? 'dub' : 'sub',
    });

    const referer = isTv
        ? `${BASE_URL}/embed/series/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/embed/movie/${encodeURIComponent(id)}`;

    const headers = {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        Referer: referer,
    };

    const fullUrl = `${BASE_URL}/api/cinema/stream/tmdb-${encodeURIComponent(id)}?${params.toString()}`;
    const mainUrl = `${fullUrl}&main=1`;

    try {
        const responses = await Promise.allSettled([
            fetchJson(fullUrl, { headers, signal: AbortSignal.timeout(15000) }),
            fetchJson(mainUrl, { headers, signal: AbortSignal.timeout(8000) }),
        ]);

        const allUrls = [];
        const seen = new Set();

        for (const r of responses) {
            if (r.status !== 'fulfilled' || !r.value?.success || !Array.isArray(r.value.streams)) continue;

            for (const stream of r.value.streams) {
                if (!stream) continue;
                const serverName = stream.serverName || stream.name || 'Server';

                if (Array.isArray(stream.qualities) && stream.qualities.length > 0) {
                    for (const q of stream.qualities) {
                        const qUrl = resolveAbsoluteUrl(q?.url);
                        if (!qUrl || !qUrl.startsWith('http') || seen.has(qUrl)) continue;
                        seen.add(qUrl);

                        const quality = q.label ? String(q.label).trim() : (stream.quality || 'Auto');
                        allUrls.push({
                            url: qUrl,
                            server: `1337Embed - ${serverName} (${quality})`,
                            quality,
                            type: detectType(qUrl, stream.isM3U8),
                            headers: PLAYBACK_HEADERS,
                        });
                    }
                }

                const resolvedUrl = resolveAbsoluteUrl(stream.url);
                if (resolvedUrl && resolvedUrl.startsWith('http') && !seen.has(resolvedUrl)) {
                    seen.add(resolvedUrl);

                    const quality = stream.quality ? String(stream.quality).trim() : 'Auto';
                    allUrls.push({
                        url: resolvedUrl,
                        server: `1337Embed - ${serverName}`,
                        quality,
                        type: detectType(resolvedUrl, stream.isM3U8),
                        headers: PLAYBACK_HEADERS,
                    });
                }
            }
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}