import { fetchJson, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://vidlink.pro';
const HEADERS = { 'User-Agent': USER_AGENT, Origin: BASE_URL, Referer: `${BASE_URL}/` };

export async function getStream(args) {
    const { id, s, e } = args || {};

    try {
        const encData = await fetchJson(`https://enc-dec.app/api/enc-vidlink?text=${id}`, { signal: AbortSignal.timeout(6000) });
        if (encData?.status !== 200 || !encData?.result) return null;

        const basePath = s ? `${BASE_URL}/api/b/tv/${encData.result}/${s}/${e || 1}` : `${BASE_URL}/api/b/movie/${encData.result}`;
        const responses = await Promise.allSettled([
            fetchJson(basePath, { headers: HEADERS, signal: AbortSignal.timeout(10000) }),
            fetchJson(`${basePath}?multiLang=0`, { headers: HEADERS, signal: AbortSignal.timeout(10000) }),
        ]);

        const allUrls = [];
        const seenUrls = new Set();

        for (const res of responses) {
            if (res.status !== 'fulfilled' || !res.value?.stream) continue;
            const stream = res.value.stream;

            if (stream.playlist && !seenUrls.has(stream.playlist)) {
                seenUrls.add(stream.playlist);
                const isDash = stream.type === 'dash' || stream.deliveryType === 'dash' || stream.playlist.includes('.mpd');
                allUrls.push({
                    url: stream.playlist,
                    quality: stream.playbackMetadata?.resolutions?.[0] ? `${stream.playbackMetadata.resolutions[0]}p` : 'Auto',
                    server: `Vidlink ${isDash ? 'DASH' : 'HLS'}`,
                    type: isDash ? 'dash' : 'hls',
                    headers: stream.playlistHeaders || {},
                });
            }

            if (stream.qualities && typeof stream.qualities === 'object') {
                const qualityOrder = ['1080', '720', '480', '360', ...Object.keys(stream.qualities)];
                const seenQualities = new Set();

                for (const q of qualityOrder) {
                    if (seenQualities.has(q)) continue;
                    seenQualities.add(q);
                    const qData = stream.qualities[q];
                    if (!qData?.url || seenUrls.has(qData.url)) continue;
                    seenUrls.add(qData.url);
                    allUrls.push({
                        url: qData.url,
                        quality: `${q}p`,
                        server: `Vidlink ${q}p`,
                        type: qData.type || 'mp4',
                        headers: qData.headers || {},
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
    } catch {
        return null;
    }
}