import { fetchJson, fetchText, formatStreamResult } from '../utils/helpers.js';

const BASE_URL = 'https://player.anthra.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function extractGrant(html) {
    if (!html) return null;
    const escapedMatch = html.match(/\\"grant\\":\\"([^\\"]+)\\"/);
    if (escapedMatch?.[1]) return escapedMatch[1];
    const plainMatch = html.match(/"grant"\s*:\s*"([^"]+)"/);
    if (plainMatch?.[1]) return plainMatch[1];
    const jwtMatch = html.match(/eyJ2Ijox[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+/);
    return jwtMatch ? jwtMatch[0] : null;
}

function extractQuality(label) {
    const s = String(label || '');
    if (/2160p?|4k/i.test(s)) return '2160p';
    if (/1440p?|2k/i.test(s)) return '1440p';
    if (/1080p?/i.test(s)) return '1080p';
    if (/720p?/i.test(s)) return '720p';
    if (/480p?/i.test(s)) return '480p';
    if (/360p?/i.test(s)) return '360p';
    return 'Auto';
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const pageUrl = isTv
        ? `${BASE_URL}/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/movie/${encodeURIComponent(id)}`;

    try {
        const html = await fetchText(pageUrl, {
            headers: {
                'User-Agent': UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(10000),
        });

        const grant = extractGrant(html);
        if (!grant) return null;

        const baseQuery = isTv
            ? `kind=tv&tmdbId=${encodeURIComponent(id)}&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}`
            : `kind=movie&tmdbId=${encodeURIComponent(id)}`;

        const apiHeaders = {
            'User-Agent': UA,
            Accept: '*/*',
            Authorization: `Bearer ${grant}`,
            Referer: pageUrl,
        };

        const stageUrls = [
            `${BASE_URL}/api/playback?${baseQuery}&stage=cached`,
            `${BASE_URL}/api/playback?${baseQuery}&stage=fast`,
        ];

        const responses = await Promise.allSettled(
            stageUrls.map(url =>
                fetchJson(url, {
                    headers: apiHeaders,
                    signal: AbortSignal.timeout(12000),
                })
            )
        );

        const allUrls = [];
        const seen = new Set();

        for (const res of responses) {
            if (res.status !== 'fulfilled' || !res.value) continue;
            const data = res.value;
            const playback = data?.playback || data?.result?.playback;
            const servers = Array.isArray(playback?.servers) ? playback.servers : [];

            for (const srv of servers) {
                const streamUrl = srv?.url;
                if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http') || seen.has(streamUrl)) {
                    continue;
                }
                seen.add(streamUrl);

                const type = srv.kind === 'mp4'
                    ? 'mp4'
                    : srv.kind === 'dash' || streamUrl.includes('.mpd')
                        ? 'dash'
                        : 'hls';

                allUrls.push({
                    url: streamUrl,
                    server: `Anthra - ${srv.label || 'Direct'}`,
                    quality: extractQuality(srv.label),
                    type,
                    headers: PLAYBACK_HEADERS,
                });
            }
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}