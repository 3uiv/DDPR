const FRAMEX_BASE = 'https://api.framextv.tech';
const STREAMOS_BASE = 'https://api.streamos.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const FRAMEX_HEADERS = {
    'User-Agent': UA,
    Referer: 'https://framextv.cc/',
    Origin: 'https://framextv.cc',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
};

const FRAMEX_FALLBACK_BASE = 'https://api.framextv.cc';

const FRAMEX_PROVIDERS = [
    'royal_champion',
    'dragon_rider',
    'super_barbarian',
    'barbarian_king',
    'executioner',
    'giant',
    'bowler',
    'velarium',
    'skeleton_king',
    'battle_copter',
];

const STREAMOS_HEADERS = {
    'User-Agent': UA,
    Referer: 'https://streamos.top/',
    Origin: 'https://streamos.top',
};

const STREAMOS_SERVERS = [
    'auto',
    'miami',
    'boise',
    'vegas',
    'reno',
    'oakland',
    'seattle',
    'phoenix',
    'atlanta',
    'portland',
    'austin',
    'dallas',
    'tampa',
    'orlando',
    'munich',
    'berlin',
    'france',
    'india',
    'mexico',
    'delhi',
];

function parseQualityHeight(quality) {
    const m = /(\d{3,4})\s*p/i.exec(String(quality || ''));
    if (m) return parseInt(m[1], 10);
    if (/4k|uhd/i.test(String(quality || ''))) return 2160;
    return 720;
}

function scoreCandidate(item) {
    let decodedUrl = item.url;
    try {
        decodedUrl = decodeURIComponent(item.url.replace(/%(?![0-9a-f]{2})/gi, '%25'));
    } catch { }
    const text = `${item.server} ${item.quality}`;
    let s = parseQualityHeight(item.quality);
    if (/english/i.test(text)) s += 500;
    if (/hindi|dubbed|\bdub\b/i.test(`${decodedUrl} ${text}`)) s -= 2000;
    if (item.type !== 'hls') s -= 100;
    if (/\bVPS\b|Server 2/i.test(item.server)) s -= 300;
    if (/^StreamOS/i.test(item.server)) s += 50;
    return s;
}

async function fetchJsonSafe(url, headers, timeoutMs = 8000) {
    try {
        const res = await fetch(url, {
            headers,
            signal: AbortSignal.timeout(timeoutMs),
        });
        return res.ok ? await res.json() : null;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;

    const queryVariations = isTv
        ? [
            `type=tv&id=${id}&season=${s}&episode=${e}&s=${s}&e=${e}&codecs=hevc`,
            `type=tv&id=${id}&season=${s}&episode=${e}&s=${s}&e=${e}`,
        ]
        : [
            `type=movie&id=${id}&codecs=hevc`,
            `type=movie&id=${id}`,
        ];

    const framexUrls = [
        `${FRAMEX_BASE}/api/stream?${queryVariations[0]}`,
        `${FRAMEX_FALLBACK_BASE}/api/stream?${queryVariations[1]}`,
        ...FRAMEX_PROVIDERS.map(p => `${FRAMEX_BASE}/api/stream?${queryVariations[0]}&provider=${p}`),
        ...FRAMEX_PROVIDERS.slice(0, 4).map(p => `${FRAMEX_BASE}/api/stream?${queryVariations[1]}&provider=${p}`),
    ];

    const streamOsBaseQuery = isTv
        ? `id=${id}&season=${s}&episode=${e}&kind=tv`
        : `id=${id}&kind=movie`;

    const framexPromises = Promise.all(
        framexUrls.map(url => fetchJsonSafe(url, FRAMEX_HEADERS, 8000))
    );

    const streamOsChecks = Promise.all(
        STREAMOS_SERVERS.slice(0, 8).map(async server => {
            const serverParam = server === 'auto' ? '' : `&server=${server}`;
            const url = `${STREAMOS_BASE}/api/relay/hls?${streamOsBaseQuery}${serverParam}`;
            try {
                const res = await fetch(url, {
                    method: 'HEAD',
                    headers: STREAMOS_HEADERS,
                    signal: AbortSignal.timeout(5000),
                });
                if (res.ok) {
                    return {
                        url,
                        server: `StreamOS - ${server.toUpperCase()}`,
                        quality: '1080p',
                        type: 'hls',
                        headers: STREAMOS_HEADERS,
                    };
                }
            } catch { }
            return null;
        })
    );

    const [framexResults, streamOsResults] = await Promise.all([framexPromises, streamOsChecks]);

    const extraAlternates = [];
    const queried = new Set(FRAMEX_PROVIDERS);
    for (const data of framexResults) {
        if (!Array.isArray(data?.alternates)) continue;
        for (const alt of data.alternates) {
            if (!alt || queried.has(alt) || /grand_warden/i.test(alt)) continue;
            queried.add(alt);
            extraAlternates.push(alt);
        }
    }

    if (extraAlternates.length) {
        const extraResults = await Promise.all(
            extraAlternates
                .slice(0, 5)
                .map(p => fetchJsonSafe(`${FRAMEX_BASE}/api/stream?${queryVariations[1]}&provider=${encodeURIComponent(p)}`, FRAMEX_HEADERS, 6000))
        );
        framexResults.push(...extraResults);
    }

    const allUrls = [];
    const seen = new Set();

    for (const data of framexResults) {
        if (!data?.success || !Array.isArray(data.sources)) continue;
        if (/grand_warden/i.test(String(data.provider || ''))) continue;
        for (const src of data.sources) {
            if (!src?.url || seen.has(src.url)) continue;
            seen.add(src.url);
            allUrls.push({
                url: src.url,
                server: `FrameX - ${src.server || data.provider || 'Direct'}`,
                quality: src.quality || 'Auto',
                type: src.type || (src.url.includes('.m3u8') ? 'hls' : 'mp4'),
                ...(src.skipProxy !== undefined ? { skipProxy: src.skipProxy } : {}),
                headers: {
                    'User-Agent': UA,
                    Referer: 'https://framextv.cc/',
                    Origin: 'https://framextv.cc',
                },
            });
        }
    }

    for (const stream of streamOsResults) {
        if (stream && !seen.has(stream.url)) {
            seen.add(stream.url);
            allUrls.push(stream);
        }
    }

    if (!allUrls.length) return null;

    allUrls.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}