import { getUA, resolveImdbId, resolveTmdbKey } from '../utils/helpers.js';

const SERVICE_ORIGIN = 'https://st.111477.xyz';

function generateManifestBaseUrl(apiKey) {
    let config = 'https://a.111477.xyz/::sort=file-desc::limit=3';
    if (apiKey) {
        config += `::tmdb=${apiKey}`;
    }
    const b64 = Buffer.from(config, 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    return `${SERVICE_ORIGIN}/config/${b64}`;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const ua = getUA();

    const imdbId = await resolveImdbId(id, isTv, apiKey);
    const targetIds = [];

    if (imdbId && imdbId.startsWith('tt')) {
        targetIds.push(imdbId);
    }
    targetIds.push(`tmdb:${id}`);

    const addonBase = generateManifestBaseUrl(apiKey);
    const seenUrls = new Set();
    const allUrls = [];

    const headers = {
        'User-Agent': ua,
        Accept: 'application/json, text/plain, */*',
    };

    for (const targetId of targetIds) {
        const endpoint = isTv
            ? `${addonBase}/stream/series/${targetId}:${s || 1}:${e || 1}.json`
            : `${addonBase}/stream/movie/${targetId}.json`;

        try {
            const res = await fetch(endpoint, {
                headers,
                signal: AbortSignal.timeout(12000),
            });

            if (!res.ok) continue;
            const data = await res.json();

            if (Array.isArray(data?.streams) && data.streams.length > 0) {
                for (const item of data.streams) {
                    if (!item || typeof item !== 'object') continue;
                    const streamUrl = String(item.url || '').trim();
                    if (!streamUrl || !streamUrl.startsWith('http') || seenUrls.has(streamUrl)) continue;

                    seenUrls.add(streamUrl);

                    const rawTitle = item.title ? String(item.title).trim() : '';
                    const rawName = item.name ? String(item.name).trim() : '111477';
                    const label = rawTitle || rawName;

                    allUrls.push({
                        url: streamUrl,
                        label,
                        server: label,
                        quality: 'Auto',
                        type: streamUrl.includes('.m3u8') ? 'hls' : 'mp4',
                        headers,
                    });
                }

                if (allUrls.length > 0) break;
            }
        } catch { }
    }

    if (allUrls.length === 0) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}