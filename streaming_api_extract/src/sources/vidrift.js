import { formatStreamResult } from '../utils/helpers.js';

const EMBEDS = ['https://embed.vidrift.in', 'https://embed.vidrift.net'];
const PARENT_ORIGIN = 'https://vidrift.net';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const path = isTv
        ? `/api/boot/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `/api/boot/movie/${encodeURIComponent(id)}`;

    try {
        let data = null;
        let activeEmbedHost = EMBEDS[0];

        for (const embedHost of EMBEDS) {
            try {
                const res = await fetch(`${embedHost}${path}`, {
                    headers: {
                        'User-Agent': UA,
                        Accept: '*/*',
                        'Accept-Language': 'en-US,en;q=0.9',
                        Referer: `${embedHost}/embed2/play`,
                        'x-embed-parent': PARENT_ORIGIN,
                        'sec-fetch-mode': 'cors',
                        'sec-fetch-site': 'same-origin',
                        'sec-fetch-dest': 'empty',
                    },
                    signal: AbortSignal.timeout(8000),
                });
                if (!res.ok) continue;

                const parsed = await res.json().catch(() => null);
                if (parsed?.meta) {
                    data = parsed;
                    activeEmbedHost = embedHost;
                    break;
                }
            } catch { }
        }

        const meta = data?.meta;
        if (!meta) return null;

        const allUrls = [];
        const seen = new Set();

        const bbUrl = typeof meta.bigbangUrl === 'string' && meta.bigbangUrl.startsWith('http')
            ? meta.bigbangUrl
            : (typeof meta.bigbangFallback === 'string' && meta.bigbangFallback.startsWith('http') ? meta.bigbangFallback : null);

        if (bbUrl && !seen.has(bbUrl)) {
            seen.add(bbUrl);
            allUrls.push({
                url: bbUrl,
                server: 'ViDrift - BigBang',
                quality: 'Auto',
                type: 'hls',
                headers: { 'User-Agent': UA },
            });
        }

        const laneChecks = await Promise.allSettled(
            [
                ['Evion', meta.evionUrl],
                ['Vexon', meta.vexonUrl],
            ].map(async ([laneLabel, laneUrl]) => {
                if (!laneUrl || typeof laneUrl !== 'string' || !laneUrl.startsWith('http')) return null;
                const checkRes = await fetch(laneUrl, {
                    method: 'HEAD',
                    headers: { 'User-Agent': UA },
                    signal: AbortSignal.timeout(1500),
                });
                return checkRes.ok ? { laneLabel, laneUrl } : null;
            })
        );

        for (const r of laneChecks) {
            if (r.status !== 'fulfilled' || !r.value) continue;
            const { laneLabel, laneUrl } = r.value;
            if (seen.has(laneUrl)) continue;
            seen.add(laneUrl);
            allUrls.push({
                url: laneUrl,
                server: `ViDrift - ${laneLabel}`,
                quality: 'Auto',
                type: 'hls',
                headers: { 'User-Agent': UA },
            });
        }

        if (Array.isArray(meta.orionStreams)) {
            for (const item of meta.orionStreams) {
                if (!item?.url || typeof item.url !== 'string') continue;
                const streamUrl = item.url.startsWith('/') ? `${activeEmbedHost}${item.url}` : item.url;
                if (!streamUrl.startsWith('http') || seen.has(streamUrl)) continue;
                seen.add(streamUrl);

                let height = 0;
                if (Array.isArray(item.rungs)) {
                    for (const r of item.rungs) {
                        if (r?.height) height = Math.max(height, r.height);
                    }
                }

                const quality = height >= 2000
                    ? '4K'
                    : height >= 1000
                        ? '1080p'
                        : height > 0
                            ? `${height}p`
                            : 'Auto';
                const rawName = item.name ? item.name.replace(/^Orion\s*[·-]\s*/i, '').trim() : 'Orion';

                allUrls.push({
                    url: streamUrl,
                    server: `ViDrift - Orion ${rawName} (${quality})`,
                    quality,
                    type: item.type === 'mp4' ? 'mp4' : 'hls',
                    headers: {
                        Referer: `${activeEmbedHost}/`,
                        'User-Agent': UA,
                    },
                });
            }
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}