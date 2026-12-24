import { formatStreamResult } from '../utils/helpers.js';

const BASE_URL = 'https://media.tung.download';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

const cookieJar = new Map();
let sessionAt = 0;
let sessionPromise = null;

function captureCookies(res) {
    try {
        const raw = typeof res.headers.getSetCookie === 'function'
            ? res.headers.getSetCookie()
            : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
        for (const entry of raw) {
            const pair = String(entry).split(';')[0].trim();
            const eq = pair.indexOf('=');
            if (eq > 0) cookieJar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
        }
    } catch { }
}

function cookieHeader() {
    if (!cookieJar.has('tt_js')) cookieJar.set('tt_js', '1');
    return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function ensureSession(referer, force = false) {
    if (!force && cookieJar.has('tt_bp') && Date.now() - sessionAt < SESSION_TTL_MS) {
        return;
    }
    if (!force && sessionPromise) return sessionPromise;

    sessionPromise = (async () => {
        try {
            const res = await fetch(`${BASE_URL}/api/pass`, {
                headers: {
                    'User-Agent': UA,
                    Accept: '*/*',
                    'Accept-Language': 'en-US,en;q=0.9',
                    Cookie: cookieHeader(),
                    Referer: referer || `${BASE_URL}/`,
                    'Sec-Fetch-Dest': 'empty',
                    'Sec-Fetch-Mode': 'cors',
                    'Sec-Fetch-Site': 'same-origin',
                },
                signal: AbortSignal.timeout(8000),
            });
            captureCookies(res);
            res.body?.cancel().catch(() => { });
            if (cookieJar.has('tt_bp')) {
                sessionAt = Date.now();
            }
        } catch { }
    })().finally(() => {
        sessionPromise = null;
    });

    return sessionPromise;
}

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
    const season = isTv ? Number(s) : 0;
    const episode = isTv ? Number(e) : 0;
    const encId = encodeURIComponent(String(id).trim());
    const streamsUrl = isTv
        ? `${BASE_URL}/api/streams/tv/${encId}?season=${encodeURIComponent(season)}&episode=${encodeURIComponent(episode)}&hevc=1`
        : `${BASE_URL}/api/streams/movie/${encId}?season=0&episode=0&hevc=1`;
    const referer = isTv
        ? `${BASE_URL}/title/tv/${encId}`
        : `${BASE_URL}/title/movie/${encId}`;

    const buildHeaders = () => ({
        'User-Agent': UA,
        Accept: '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Content-Type': 'application/json',
        Cookie: cookieHeader(),
        Referer: referer,
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
    });

    try {
        await ensureSession(referer, false);

        let listRes = await fetch(streamsUrl, {
            headers: buildHeaders(),
            signal: AbortSignal.timeout(8000),
        });
        captureCookies(listRes);

        if (listRes.status === 403 || listRes.status === 429) {
            listRes.body?.cancel().catch(() => { });
            await ensureSession(referer, true);
            listRes = await fetch(streamsUrl, {
                headers: buildHeaders(),
                signal: AbortSignal.timeout(8000),
            });
            captureCookies(listRes);
        }

        if (!listRes.ok) return null;

        const listData = await listRes.json().catch(() => null);
        const items = Array.isArray(listData?.items) ? listData.items : [];
        if (!items.length || listData?.not_out) return null;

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

        const allUrls = [];
        const seen = new Set();

        for (const pick of picked) {
            const playRes = await fetch(`${BASE_URL}/api/play`, {
                method: 'POST',
                headers: {
                    ...buildHeaders(),
                    Origin: BASE_URL,
                },
                body: JSON.stringify({
                    info_hash: pick.info_hash,
                    magnet: pick.magnet,
                    season,
                    episode,
                    label: pick.title,
                    direct: true,
                    tmdb: Number(id) || id,
                    media: isTv ? 'tv' : 'movie',
                    hevc: 1,
                }),
                signal: AbortSignal.timeout(10000),
            });
            captureCookies(playRes);

            if (playRes.status === 403 || playRes.status === 429) break;
            if (!playRes.ok) continue;

            const data = await playRes.json().catch(() => null);
            if (data?.state !== 'ready' || !data?.url) continue;

            const streamUrl = data.url.startsWith('http')
                ? data.url
                : `${BASE_URL}${data.url.startsWith('/') ? '' : '/'}${data.url}`;
            if (seen.has(streamUrl)) continue;
            seen.add(streamUrl);

            const quality = parseQuality(data.file || pick.title);
            const type = streamUrl.includes('.m3u8')
                ? 'hls'
                : streamUrl.includes('.mpd')
                    ? 'dash'
                    : streamUrl.includes('.mkv')
                        ? 'mkv'
                        : 'mp4';

            allUrls.push({
                url: streamUrl,
                server: `TungTube - ${quality}`,
                quality,
                type,
                headers: {
                    'User-Agent': UA,
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                    Cookie: cookieHeader(),
                },
            });
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality));

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}