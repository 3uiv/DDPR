const BASE_URL = 'https://fmfau.com';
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

const PROVIDERS = [
    'moovie',
    'mapple',
    'anikoto',
    'anikototv',
    'anistream',
    'aniwave',
    'animex',
    'yenime',
    'otakutsu',
    'vidnest',
    'phantomflix',
    'movy',
    'cinetaro',
    'filmu',
    'streamingunity',
    'vaultplayer',
    'vixsrc',
    'ernax',
    'watchflux',
    'xtream',
    'rarefilmm'
];

function extractStreams(data, providerName) {
    const list = [];
    if (!data) return list;

    const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data.sources)
            ? data.sources
            : Array.isArray(data.streams)
                ? data.streams
                : Array.isArray(data.data?.sources)
                    ? data.data.sources
                    : Array.isArray(data.result?.sources)
                        ? data.result.sources
                        : [];

    for (const item of rawList) {
        const streamUrl = item?.url || item?.file || item?.src || (typeof item === 'string' ? item : null);
        if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http')) continue;

        let quality = item.quality || item.label || 'Auto';
        if (/^\d+$/i.test(quality)) quality = `${quality}p`;

        const type = item.type || item.format || (streamUrl.includes('.m3u8')
            ? 'hls'
            : streamUrl.includes('.mpd')
                ? 'dash'
                : 'mp4');

        const server = item.name || item.server || providerName;

        list.push({
            url: streamUrl,
            server: `Fmovies4U - ${server}`,
            quality,
            type,
            headers: PLAYBACK_HEADERS,
        });
    }

    const singleUrl = data.url || data.file || data.src || data.stream?.url || data.stream;
    if (typeof singleUrl === 'string' && singleUrl.startsWith('http')) {
        const type = data.type || (singleUrl.includes('.m3u8')
            ? 'hls'
            : singleUrl.includes('.mpd')
                ? 'dash'
                : 'mp4');

        list.push({
            url: singleUrl,
            server: `Fmovies4U - ${providerName}`,
            quality: data.quality || 'Auto',
            type,
            headers: PLAYBACK_HEADERS,
        });
    }

    return list;
}

export async function getStream(args) {
    const { id, s, e, title, year, imdbId, audio } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const baseParams = new URLSearchParams({
        tmdbId: String(id),
        mediaType: isTv ? 'tv' : 'movie',
        title: String(title || ''),
        year: String(year || ''),
        imdbId: String(imdbId || ''),
        audioPreference: audio || 'sub',
    });

    if (isTv) {
        baseParams.set('season', String(s));
        baseParams.set('episode', String(e));
        baseParams.set('seasonTitle', `Season ${s}`);
    }

    const responses = await Promise.allSettled(
        PROVIDERS.map(async provider => {
            const res = await fetch(`${BASE_URL}/api/sources/${provider}?${baseParams.toString()}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(10000),
            });
            if (!res.ok) return null;
            const data = await res.json().catch(() => null);
            return { provider, data };
        })
    );

    const allUrls = [];
    const seen = new Set();

    for (const r of responses) {
        if (r.status !== 'fulfilled' || !r.value?.data) continue;
        const provName = r.value.provider.charAt(0).toUpperCase() + r.value.provider.slice(1);
        const extracted = extractStreams(r.value.data, provName);

        for (const item of extracted) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            allUrls.push(item);
        }
    }

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}