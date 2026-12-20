const BASE_URL = 'https://4movie.in';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    'User-Agent': UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
};

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;

    let query = isTv
        ? `tmdb=${id}&type=tv&season=${s}&episode=${e}`
        : `tmdb=${id}&type=movie`;

    if (args?.title) query += `&title=${encodeURIComponent(args.title)}`;
    if (args?.year) query += `&year=${encodeURIComponent(args.year)}`;

    const targetUrl = `${BASE_URL}/api/hubcloud?${query}`;

    const res = await fetch(targetUrl, { headers: HEADERS }).catch(() => null);
    if (!res || !res.ok) return null;

    const data = await res.json().catch(() => null);
    if (!data?.ok || !Array.isArray(data.streams) || !data.streams.length) return null;

    const allUrls = [];
    const seen = new Set();

    for (const stream of data.streams) {
        if (stream.rawUrl && !seen.has(stream.rawUrl)) {
            seen.add(stream.rawUrl);
            allUrls.push({
                url: stream.rawUrl,
                server: `4Movies - ${stream.name || 'Direct'}`,
                quality: stream.quality || 'Auto',
                type: stream.type || (stream.rawUrl.includes('.m3u8') ? 'hls' : 'mp4'),
                headers: PLAYBACK_HEADERS,
            });
        }

        if (stream.url) {
            const proxyUrl = stream.url.startsWith('http')
                ? stream.url
                : `${BASE_URL}${stream.url.startsWith('/') ? '' : '/'}${stream.url}`;

            if (!seen.has(proxyUrl)) {
                seen.add(proxyUrl);
                allUrls.push({
                    url: proxyUrl,
                    server: `4Movies - ${stream.name ? `${stream.name} (Proxy)` : 'Proxy'}`,
                    quality: stream.quality || 'Auto',
                    type: stream.type || 'hls',
                    headers: PLAYBACK_HEADERS,
                });
            }
        }
    }

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}