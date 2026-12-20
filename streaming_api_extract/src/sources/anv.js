import { USER_AGENT, fetchText, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://anv.to';
let cachedCookie = null;
let cookieExpiresAt = 0;
let cookiePromise = null;

async function getShiroCookie() {
    if (cachedCookie && Date.now() < cookieExpiresAt) {
        return cachedCookie;
    }
    if (cookiePromise) return cookiePromise;

    cookiePromise = (async () => {
        try {
            let targetUrl = `${BASE_URL}/anime/aoki-denshou-welsh-shedar-626fd-episode-5`;
            try {
                const xmlText = await fetchText(`${BASE_URL}/recents.xml`, {
                    signal: AbortSignal.timeout(3500),
                });
                const match = xmlText?.match(/<link>(https:\/\/anv\.to\/anime\/[^<]+)<\/link>/);
                if (match?.[1]) targetUrl = match[1];
            } catch { }

            const res = await fetch(targetUrl, {
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: `${BASE_URL}/`,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
                signal: AbortSignal.timeout(4000),
            });

            const getCookieHeader = typeof res.headers.getSetCookie === 'function'
                ? res.headers.getSetCookie()
                : [res.headers.get('set-cookie')].filter(Boolean);

            for (const c of getCookieHeader) {
                const m = String(c).match(/shiro_watch=([^;]+)/);
                if (m) {
                    cachedCookie = `shiro_watch=${m[1].trim()}`;
                    cookieExpiresAt = Date.now() + 20 * 60 * 60 * 1000;
                    break;
                }
            }

            return cachedCookie || '';
        } catch {
            return '';
        } finally {
            cookiePromise = null;
        }
    })();

    return cookiePromise;
}

async function resolveAnimeIds(title) {
    if (!title) return { malId: null, anilistId: null };
    try {
        const res = await fetch('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                query: 'query($search: String) { Media(search: $search, type: ANIME) { id idMal } }',
                variables: { search: title },
            }),
            signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
            const data = await res.json();
            return {
                anilistId: data?.data?.Media?.id || null,
                malId: data?.data?.Media?.idMal || null,
            };
        }
    } catch { }
    return { malId: null, anilistId: null };
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey);
    if (!meta?.isAnime) return null;

    const title = meta.title || (Array.isArray(meta.titles) ? meta.titles[0] : null);
    const { malId, anilistId } = await resolveAnimeIds(title);
    if (!anilistId) return null;

    const episode = isTv ? (parseInt(e, 10) || 1) : 1;
    const cookie = await getShiroCookie();

    const requestHeaders = {
        'Content-Type': 'application/json',
        Origin: BASE_URL,
        Referer: `${BASE_URL}/`,
        'User-Agent': USER_AGENT,
        ...(cookie ? { Cookie: cookie } : {}),
        Accept: '*/*',
    };

    try {
        const res = await fetch(`${BASE_URL}/api/episode`, {
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify({
                anilistId,
                malId: malId || null,
                episode,
            }),
            signal: AbortSignal.timeout(5000),
        });

        if (!res.ok) return null;
        const data = await res.json();
        if (data?.status !== 'ready' || !Array.isArray(data?.variants) || data.variants.length === 0) {
            return null;
        }

        const playbackHeaders = {
            Origin: BASE_URL,
            Referer: `${BASE_URL}/`,
            ...(cookie ? { Cookie: cookie } : {}),
            'User-Agent': USER_AGENT,
        };

        const allUrls = [];
        const seen = new Set();

        for (const variant of data.variants) {
            const variantType = (variant.id || 'sub').toLowerCase();
            const variantLabel = variant.label || (variantType === 'dub' ? 'Dub' : 'Sub');
            const sources = Array.isArray(variant.sources) ? variant.sources : [];

            for (const src of sources) {
                if (!src?.url) continue;
                const fullUrl = src.url.startsWith('http') ? src.url : `${BASE_URL}${src.url}`;
                if (seen.has(fullUrl)) continue;
                seen.add(fullUrl);

                const serverName = (src.label || 'Default').trim();

                allUrls.push({
                    url: fullUrl,
                    server: `ANV - ${serverName} (${variantLabel})`,
                    quality: 'Auto',
                    type: fullUrl.includes('.m3u8') ? 'hls' : 'mp4',
                    headers: playbackHeaders,
                });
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