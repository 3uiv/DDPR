import DOWNLOADS from "../download_config.js";

export async function fetchDownloads(sdkOrId, idOrS = null, sOrE = null, maybeE = null, options = {}) {
    let sdk = null;
    let id = sdkOrId;
    let s = idOrS;
    let e = sOrE;
    let opts = options || {};

    if (sdkOrId && typeof sdkOrId === 'object' && typeof sdkOrId.getStream === 'function') {
        sdk = sdkOrId;
        id = idOrS;
        s = sOrE;
        e = maybeE;
    }

    if (!sdk || !id) return [];

    const targetSource = opts.source || null;
    const clientIP = opts.clientIP || null;
    const activeSources = DOWNLOADS.filter(cfg => !cfg.disabled && (!targetSource || cfg.key === targetSource));
    const seenUrls = new Set();
    const downloads = [];

    await Promise.allSettled(
        activeSources.map(async (cfg) => {
            try {
                const res = await sdk.getStream(cfg.key, id, s, e, clientIP);
                if (!res) return;

                const items = Array.isArray(res.allUrls) && res.allUrls.length > 0
                    ? res.allUrls
                    : (res.url ? [{ url: res.url, label: cfg.label, headers: res.headers }] : []);

                for (const item of items) {
                    if (!item?.url || typeof item.url !== 'string') continue;
                    const url = item.url.trim();

                    if (!/^https?:\/\//i.test(url)) continue;
                    if (item.type === 'hls' || item.type === 'dash' || /\.m3u8(\?|$)/i.test(url) || /\.mpd(\?|$)/i.test(url)) continue;
                    if (seenUrls.has(url)) continue;

                    seenUrls.add(url);

                    downloads.push({
                        source: cfg.key,
                        label: item.label || item.server || cfg.label,
                        url,
                        quality: item.quality || 'Auto',
                        type: item.type || (/\.mkv(\?|$)/i.test(url) ? 'mkv' : 'mp4'),
                        ...(item.headers || res.headers ? { headers: item.headers || res.headers } : {}),
                    });
                }
            } catch { }
        })
    );

    return downloads;
}