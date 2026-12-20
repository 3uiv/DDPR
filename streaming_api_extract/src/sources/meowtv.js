const BASE_URL = 'https://api.meowtv.ru';
const DEC_API = 'https://enc-dec.app/api';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    'User-Agent': UA,
    Origin: 'https://meowtv.ru',
    Referer: 'https://meowtv.ru/',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
};

const SERVERS = [
    { id: 'acme', label: 'Acme' },
    { id: 'dcloud', label: 'Dcloud' },
    { id: 'tik', label: 'TCloud' },
    { id: 'ipcloud', label: 'IPcloud' },
    { id: 'turkce', label: 'Türkçe', movieOnly: true },
    { id: 'hindi', label: 'Hindi' },
    { id: 'english', label: 'English' },
];

async function decryptMeow(data) {
    try {
        const res = await fetch(`${DEC_API}/dec-meowtv`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': UA,
            },
            body: JSON.stringify({ data }),
        });
        if (!res.ok) return null;
        const json = await res.json();
        return json?.status === 200 ? json.result : null;
    } catch {
        return null;
    }
}

function extractUrls(result) {
    const urls = [];
    if (!result) return urls;
    if (typeof result === 'string' && /^https?:\/\//.test(result)) {
        urls.push({ url: result, quality: 'Auto', type: result.includes('.m3u8') ? 'hls' : 'mp4' });
    } else if (result?.url && typeof result.url === 'string') {
        urls.push({
            url: result.url,
            quality: result.quality || 'Auto',
            type: result.type || (result.url.includes('.m3u8') ? 'hls' : 'mp4'),
        });
    } else if (Array.isArray(result?.sources)) {
        for (const s of result.sources) {
            if (s?.url) {
                urls.push({
                    url: s.url,
                    quality: s.quality || 'Auto',
                    type: s.type || (s.url.includes('.m3u8') ? 'hls' : 'mp4'),
                });
            }
        }
    } else if (result?.stream) {
        const sUrl = typeof result.stream === 'string' ? result.stream : result.stream?.url;
        if (sUrl) {
            urls.push({
                url: sUrl,
                quality: result.stream?.quality || 'Auto',
                type: sUrl.includes('.m3u8') ? 'hls' : 'mp4',
            });
        }
    }
    return urls;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;

    const ticketRes = await fetch(`${BASE_URL}/streams/ticket`, {
        method: 'POST',
        headers: HEADERS,
    }).then(r => (r.ok ? r.json() : null)).catch(() => null);

    const ticket = ticketRes?.ticket;
    if (!ticket) return null;

    const requestHeaders = {
        ...HEADERS,
        'X-Stream-Ticket': ticket,
    };

    const targetServers = isTv ? SERVERS.filter(srv => !srv.movieOnly) : SERVERS;

    const responses = await Promise.allSettled(
        targetServers.map(async server => {
            const url = isTv
                ? `${BASE_URL}/streams/tv/${id}/${s}/${e}?s=${encodeURIComponent(server.id)}`
                : `${BASE_URL}/streams/movie/${id}?s=${encodeURIComponent(server.id)}`;

            const res = await fetch(url, { headers: requestHeaders });
            if (!res.ok) return null;
            const data = await res.json();
            const decrypted = await decryptMeow(data);
            return { server, decrypted };
        })
    );

    const allUrls = [];
    const seen = new Set();

    for (const res of responses) {
        if (res.status !== 'fulfilled' || !res.value?.decrypted) continue;
        const { server, decrypted } = res.value;
        const found = extractUrls(decrypted);

        for (const item of found) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            allUrls.push({
                url: item.url,
                server: `MeowTV - ${server.label}`,
                quality: item.quality || 'Auto',
                type: item.type || (item.url.includes('.m3u8') ? 'hls' : 'mp4'),
                headers: {
                    Referer: 'https://meowtv.ru/',
                    Origin: 'https://meowtv.ru',
                    'User-Agent': UA,
                },
            });
        }
    }

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}