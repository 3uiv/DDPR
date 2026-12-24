import { formatStreamResult, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://player.vpn84.xyz';
const RESOLVE_URL = `${BASE_URL}/r2/api/resolve`;

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

async function resolveIndex(mediaId, index, referer) {
    try {
        const res = await fetch(RESOLVE_URL, {
            method: 'POST',
            headers: {
                'User-Agent': USER_AGENT,
                'Content-Type': 'application/json',
                Accept: '*/*',
                Origin: BASE_URL,
                Referer: referer,
            },
            body: JSON.stringify({
                type: 'r2',
                id: mediaId,
                season: 0,
                episode: 0,
                index,
            }),
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        return await res.json().catch(() => null);
    } catch {
        return null;
    }
}

function extractFromResponse(data, index, total, allUrls, seen) {
    if (!data?.ok) return;

    const format = data.format === 'mp4' ? 'mp4' : 'hls';
    const prefix = total > 1 ? `VPN84 - Server ${index + 1}` : 'VPN84';

    if (Array.isArray(data.qualities) && data.qualities.length > 0) {
        const sorted = [...data.qualities].sort((a, b) => (Number(b?.height) || 0) - (Number(a?.height) || 0));
        for (const q of sorted) {
            const streamUrl = q?.url;
            if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http') || seen.has(streamUrl)) {
                continue;
            }
            seen.add(streamUrl);
            const quality = q.label || (q.height ? `${q.height}p` : 'Auto');
            allUrls.push({
                url: streamUrl,
                server: `${prefix} (${quality})`,
                quality,
                type: streamUrl.includes('.mpd') ? 'dash' : (streamUrl.includes('.mp4') ? 'mp4' : format),
                headers: PLAYBACK_HEADERS,
            });
        }
    }

    if (data.url && typeof data.url === 'string' && data.url.startsWith('http') && !seen.has(data.url)) {
        seen.add(data.url);
        allUrls.push({
            url: data.url,
            server: prefix,
            quality: 'Auto',
            type: data.url.includes('.mpd') ? 'dash' : (data.url.includes('.mp4') ? 'mp4' : format),
            headers: PLAYBACK_HEADERS,
        });
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const imdbId = String(id).startsWith('tt') ? String(id) : await resolveImdbId(id, isTv, apiKey);
    if (!imdbId) return null;

    const mediaId = isTv ? `${imdbId}/${s}/${e}` : imdbId;
    const referer = `${BASE_URL}/embed/${mediaId}`;

    try {
        const first = await resolveIndex(mediaId, 0, referer);
        if (!first?.ok) return null;

        const allUrls = [];
        const seen = new Set();
        const total = Math.max(1, Number(first.total) || 1);

        extractFromResponse(first, 0, total, allUrls, seen);

        if (total > 1) {
            const extraCount = Math.min(total - 1, 3);
            const extras = await Promise.allSettled(
                Array.from({ length: extraCount }, (_, i) => resolveIndex(mediaId, i + 1, referer))
            );
            extras.forEach((res, i) => {
                if (res.status === 'fulfilled' && res.value?.ok) {
                    extractFromResponse(res.value, i + 1, total, allUrls, seen);
                }
            });
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}