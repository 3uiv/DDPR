const BASE_URL = 'https://braflix.dev';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    Origin: BASE_URL,
    Referer: `${BASE_URL}/`,
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
};

const PLAYBACK_HEADERS = {
    Origin: BASE_URL,
    Referer: `${BASE_URL}/`,
};

export async function getStream(args) {
    const { id, s, e } = args || {};
    const idNum = parseInt(id, 10);
    if (!idNum) return null;

    const isTv = s != null && e != null;
    const targetSeason = isTv ? (s || 1) : 1;
    const targetEpisode = isTv ? (e || 1) : 1;

    const path = isTv
        ? `/api/play/tv/${idNum}/${targetSeason}/${targetEpisode}`
        : `/api/play/movie/${idNum}`;

    try {
        const res = await fetch(`${BASE_URL}${path}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        const data = await res.json();

        if (data?.status !== 'ready' || !data.result?.file?.stream) {
            return null;
        }

        const rawStreamPath = data.result.file.stream;
        const fullStreamUrl = rawStreamPath.startsWith('http')
            ? rawStreamPath
            : `${BASE_URL}${rawStreamPath}`;

        const qualityRaw = String(data.result.source?.quality || '1080,720,480');
        const qualityParts = qualityRaw.split(',').map(q => q.trim()).filter(Boolean);
        const maxQ = qualityParts.reduce((acc, curr) => {
            const num = parseInt(curr, 10);
            return num > acc ? num : acc;
        }, 0);

        const quality = maxQ > 0 ? `${maxQ}p` : 'Auto';
        const qualitySummary = qualityParts.length > 0
            ? qualityParts.map(q => `${q}p`).join('/')
            : 'DASH';

        const streamType = fullStreamUrl.includes('.mpd')
            ? 'dash'
            : fullStreamUrl.includes('.m3u8')
                ? 'hls'
                : 'dash';

        const allUrls = [{
            url: fullStreamUrl,
            server: `Braflix - DASH (${qualitySummary})`,
            quality,
            type: streamType,
            headers: PLAYBACK_HEADERS,
        }];

        return {
            url: fullStreamUrl,
            headers: PLAYBACK_HEADERS,
            allUrls,
        };
    } catch {
        return null;
    }
}