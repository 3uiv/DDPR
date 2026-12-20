import { fetchJson, formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://media.tung.download';

function parseQuality(title) {
    const t = String(title || '');
    if (/2160p|4k|uhd/i.test(t)) return '2160p';
    if (/1440p|2k/i.test(t)) return '1440p';
    if (/1080p|fhd/i.test(t)) return '1080p';
    if (/720p|hd/i.test(t)) return '720p';
    if (/480p/i.test(t)) return '480p';
    return 'Auto';
}

function qualityScore(q) {
    if (q === '2160p') return 5;
    if (q === '1440p') return 4;
    if (q === '1080p') return 3;
    if (q === '720p') return 2;
    if (q === '480p') return 1;
    return 0;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const encId = encodeURIComponent(String(id).trim());
    const streamsUrl = isTv
        ? `${BASE_URL}/api/streams/tv/${encId}?season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}&hevc=1`
        : `${BASE_URL}/api/streams/movie/${encId}?hevc=1`;
    const referer = isTv
        ? `${BASE_URL}/title/tv/${encId}`
        : `${BASE_URL}/title/movie/${encId}`;

    try {
        const listData = await fetchJson(streamsUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'application/json',
                Referer: referer,
            },
            signal: AbortSignal.timeout(8000),
        });

        const items = Array.isArray(listData?.items) ? listData.items : [];
        const byLightest = (a, b) => (a.size || Infinity) - (b.size || Infinity);
        const cachedAll = items
            .filter(x => x && x.cached && x.info_hash && x.magnet)
            .map(x => ({
                ...x,
                _q: parseQuality(x.title),
                _isImax: /\bimax\b/i.test(x.title || ''),
            }));

        const pickLightest = q => {
            const matches = cachedAll.filter(x => x._q === q);
            if (!matches.length) return null;
            const nonImax = matches.filter(x => !x._isImax).sort(byLightest);
            return nonImax[0] || matches.sort(byLightest)[0];
        };

        const picked = [pickLightest('2160p'), pickLightest('1080p')].filter(Boolean);
        if (!picked.length && cachedAll.length) {
            picked.push(cachedAll.sort(byLightest)[0]);
        }
        if (!picked.length) return null;

        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        const resolved = await Promise.allSettled(
            picked.map(async pick => {
                const data = await fetchJson(`${BASE_URL}/api/play`, {
                    method: 'POST',
                    headers: {
                        'User-Agent': USER_AGENT,
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        Referer: referer,
                        Origin: BASE_URL,
                    },
                    body: JSON.stringify({
                        info_hash: pick.info_hash,
                        magnet: pick.magnet,
                        ...(isTv ? { season: Number(s), episode: Number(e) } : {}),
                        label: pick.title,
                    }),
                    signal: AbortSignal.timeout(10000),
                });

                if (data?.state !== 'ready' || !data?.url) return null;

                const streamUrl = data.url.startsWith('http')
                    ? data.url
                    : `${BASE_URL}${data.url.startsWith('/') ? '' : '/'}${data.url}`;
                const quality = parseQuality(data.file || pick.title);
                const type = streamUrl.includes('.m3u8')
                    ? 'hls'
                    : streamUrl.includes('.mpd')
                        ? 'dash'
                        : streamUrl.includes('.mkv')
                            ? 'mkv'
                            : 'mp4';

                return {
                    url: streamUrl,
                    server: `TungTube - ${quality}`,
                    quality,
                    type,
                    headers: playbackHeaders,
                };
            })
        );

        const allUrls = [];
        const seen = new Set();

        for (const r of resolved) {
            if (r.status !== 'fulfilled' || !r.value?.url || seen.has(r.value.url)) continue;
            seen.add(r.value.url);
            allUrls.push(r.value);
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality));

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}