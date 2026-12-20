import crypto from 'node:crypto';

const BASE_URL = 'https://theemoviedb.hexa.su';
const CAP_URL = 'https://cap.hexa.su/15d2cf0395';
const DEC_API = 'https://enc-dec.app/api';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const CHALLENGE_HEADERS = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8,fr;q=0.7,bg;q=0.6,pl;q=0.5,id;q=0.4,zh-CN;q=0.3,zh;q=0.2,ja;q=0.1,es;q=0.1',
    Origin: 'https://hexa.su',
    Referer: 'https://hexa.su/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 OPR/129.0.0.0 (Edition std-2)',
};

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: 'https://hexa.su/',
    Origin: 'https://hexa.su',
};

let cachedCapToken = null;
let tokenUseCount = 0;

async function fetchCapToken() {
    if (cachedCapToken && tokenUseCount < 18) {
        tokenUseCount++;
        return cachedCapToken;
    }

    try {
        const chalRes = await fetch(`${CAP_URL}/challenge`, {
            method: 'POST',
            headers: CHALLENGE_HEADERS,
            signal: AbortSignal.timeout(8000),
        });
        if (!chalRes.ok) return null;
        const challengeData = await chalRes.json();

        const encRes = await fetch(`${DEC_API}/enc-hexa`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': UA,
            },
            body: JSON.stringify({ challenge_data: challengeData }),
            signal: AbortSignal.timeout(8000),
        });
        if (!encRes.ok) return null;
        const encJson = await encRes.json();
        if (encJson?.status !== 200 || !encJson.result) return null;

        const redeemRes = await fetch(`${CAP_URL}/redeem`, {
            method: 'POST',
            headers: CHALLENGE_HEADERS,
            body: JSON.stringify(encJson.result),
            signal: AbortSignal.timeout(8000),
        });
        if (!redeemRes.ok) return null;
        const redeemJson = await redeemRes.json();

        if (redeemJson?.token) {
            cachedCapToken = redeemJson.token;
            tokenUseCount = 1;
            return cachedCapToken;
        }
    } catch {
        cachedCapToken = null;
    }
    return null;
}

function extractStreams(result) {
    const list = [];
    if (!result) return list;

    const data = typeof result === 'string' && (result.startsWith('{') || result.startsWith('['))
        ? JSON.parse(result)
        : result;

    if (typeof data === 'string' && /^https?:\/\//.test(data)) {
        list.push({
            url: data,
            server: 'Hexa - Direct',
            quality: 'Auto',
            type: data.includes('.m3u8') ? 'hls' : (data.includes('.mpd') ? 'dash' : 'mp4'),
            headers: PLAYBACK_HEADERS,
        });
        return list;
    }

    const rawSources = Array.isArray(data)
        ? data
        : Array.isArray(data?.sources)
            ? data.sources
            : Array.isArray(data?.streams)
                ? data.streams
                : [];

    for (const item of rawSources) {
        const streamUrl = item?.url || item?.file || item?.src || (typeof item === 'string' ? item : null);
        if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http')) continue;

        let quality = item.quality || item.label || 'Auto';
        if (/^\d+$/i.test(quality)) quality = `${quality}p`;

        list.push({
            url: streamUrl,
            server: `Hexa - ${item.server || item.name || 'Direct'}`,
            quality,
            type: item.type || (streamUrl.includes('.m3u8') ? 'hls' : (streamUrl.includes('.mpd') ? 'dash' : 'mp4')),
            headers: PLAYBACK_HEADERS,
        });
    }

    if (data?.url && typeof data.url === 'string' && data.url.startsWith('http')) {
        list.push({
            url: data.url,
            server: `Hexa - ${data.server || 'Direct'}`,
            quality: data.quality || 'Auto',
            type: data.type || (data.url.includes('.m3u8') ? 'hls' : (data.url.includes('.mpd') ? 'dash' : 'mp4')),
            headers: PLAYBACK_HEADERS,
        });
    }

    return list;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    const idNum = parseInt(id, 10);
    if (!idNum) return null;

    const isTv = s != null && e != null;
    const path = isTv
        ? `/api/tmdb/tv/${idNum}/season/${s}/episode/${e}/images`
        : `/api/tmdb/movie/${idNum}/images`;

    const capToken = await fetchCapToken();
    if (!capToken) return null;

    const key = crypto.randomBytes(32).toString('hex');

    const headers = {
        'User-Agent': UA,
        Referer: 'https://hexa.su/',
        Origin: 'https://hexa.su',
        Accept: 'text/plain',
        'X-Fingerprint-Lite': 'e9136c41504646444',
        'X-Cap-Token': capToken,
        'X-Api-Key': key,
    };

    try {
        const res = await fetch(`${BASE_URL}${path}`, {
            headers,
            signal: AbortSignal.timeout(12000),
        });

        if (!res.ok) {
            cachedCapToken = null;
            return null;
        }

        const encryptedText = (await res.text()).trim();
        if (!encryptedText) return null;

        const decRes = await fetch(`${DEC_API}/dec-hexa`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': UA,
            },
            body: JSON.stringify({ text: encryptedText, key }),
            signal: AbortSignal.timeout(10000),
        });

        if (!decRes.ok) return null;
        const decJson = await decRes.json();
        if (decJson?.status !== 200 || !decJson.result) return null;

        const streams = extractStreams(decJson.result);
        if (!streams.length) return null;

        const allUrls = [];
        const seen = new Set();

        for (const item of streams) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            allUrls.push(item);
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