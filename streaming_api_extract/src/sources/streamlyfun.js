import { fetchJson, formatStreamResult, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://streamlyfun.nl';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    'User-Agent': UA,
    Accept: '*/*',
    Referer: `${BASE_URL}/`,
};

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

let cachedToken = null;
let tokenPromise = null;

async function getStreamToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedToken && cachedToken.expiresAt - 60000 > now) {
        return cachedToken.token;
    }
    if (!forceRefresh && tokenPromise) return tokenPromise;

    tokenPromise = (async () => {
        try {
            const res = await fetch(`${BASE_URL}/api/stream/token`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) return null;
            const data = await res.json().catch(() => null);
            if (!data?.token) return null;
            const expiresIn = Number(data.expiresIn) || 600;
            cachedToken = {
                token: data.token,
                expiresAt: Date.now() + expiresIn * 1000,
            };
            return cachedToken.token;
        } catch {
            return null;
        } finally {
            tokenPromise = null;
        }
    })();

    return tokenPromise;
}

async function fetchResolveWithToken(basePath, timeoutMs = 12000) {
    const buildUrl = tok => {
        if (!tok) return `${BASE_URL}${basePath}`;
        const sep = basePath.includes('?') ? '&' : '?';
        return `${BASE_URL}${basePath}${sep}t=${encodeURIComponent(tok)}`;
    };

    const tok1 = await getStreamToken(false);
    let res = await fetch(buildUrl(tok1), {
        headers: HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 401) {
        const tok2 = await getStreamToken(true);
        if (tok2 && tok2 !== tok1) {
            res = await fetch(buildUrl(tok2), {
                headers: HEADERS,
                signal: AbortSignal.timeout(timeoutMs),
            });
        }
    }

    if (!res.ok) return null;
    return await res.json().catch(() => null);
}

function resolveAbsoluteUrl(url) {
    if (!url || typeof url !== 'string') return '';
    return url.startsWith('http') ? url : new URL(url, BASE_URL).href;
}

function detectType(url) {
    if (url.includes('.mpd')) return 'dash';
    if (url.includes('.mp4') || url.includes('.webm')) return 'mp4';
    return 'hls';
}

export async function getStream(args) {
    const { id, s, e, audio, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey);
    const title = meta?.title || String(id);
    const year = meta?.year ? String(meta.year) : '';
    const isAnime = Boolean(meta?.isAnime);
    const audioPref = audio || 'sub';

    try {
        const [serversData] = await Promise.all([
            fetchJson(`${BASE_URL}/api/stream/servers`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(8000),
            }),
            getStreamToken(false),
        ]);

        if (!serversData?.success) return null;

        const disabled = new Set(Array.isArray(serversData.disabledIds) ? serversData.disabledIds : []);
        const activeServers = Array.isArray(serversData.activeServers) ? serversData.activeServers : [];
        const activeMap = new Map(activeServers.map(srv => [srv.id, srv]));

        const chain = isAnime
            ? (audioPref === 'dub' ? serversData.animeDubChain : serversData.animeSubChain)
            : serversData.generalChain;

        const serverIds = (Array.isArray(chain) && chain.length > 0
            ? chain
            : activeServers.filter(srv => srv.isNativeHLS !== false).map(srv => srv.id)
        ).filter(srvId => {
            if (!srvId || disabled.has(srvId)) return false;
            const info = activeMap.get(srvId);
            return !info || info.isNativeHLS !== false;
        });

        if (!serverIds.length) return null;

        const baseParams = {
            tmdbId: String(id),
            title,
            type: isTv ? 'tv' : 'movie',
            season: isTv ? String(s) : '1',
            episode: isTv ? String(e) : '1',
            audio: audioPref,
            ...(year ? { year } : {}),
        };

        const responses = await Promise.allSettled(
            serverIds.map(async serverId => {
                const params = new URLSearchParams({
                    server: serverId,
                    ...baseParams,
                });
                const data = await fetchResolveWithToken(`/api/stream/resolve?${params.toString()}`, 12000);
                return { serverId, data };
            })
        );

        const allUrls = [];
        const seen = new Set();

        for (const res of responses) {
            if (res.status !== 'fulfilled' || !res.value?.data) continue;
            const { serverId, data } = res.value;
            if (!data.success || data.mode !== 'hls') continue;

            const info = activeMap.get(serverId);
            const serverLabel = data.serverName || info?.name || serverId;

            if (Array.isArray(data.qualitySources) && data.qualitySources.length > 0) {
                for (const qSrc of data.qualitySources) {
                    const streamUrl = resolveAbsoluteUrl(qSrc?.streamUrl);
                    if (!streamUrl || seen.has(streamUrl)) continue;
                    seen.add(streamUrl);

                    allUrls.push({
                        url: streamUrl,
                        server: `StreamlyFun - ${serverLabel}`,
                        quality: qSrc.label || (qSrc.height ? `${qSrc.height}p` : 'Auto'),
                        type: detectType(streamUrl),
                        headers: PLAYBACK_HEADERS,
                    });
                }
            }

            const mainUrl = resolveAbsoluteUrl(data.streamUrl);
            if (mainUrl && !seen.has(mainUrl)) {
                seen.add(mainUrl);

                allUrls.push({
                    url: mainUrl,
                    server: `StreamlyFun - ${serverLabel}`,
                    quality: data.quality || 'Auto',
                    type: detectType(mainUrl),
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