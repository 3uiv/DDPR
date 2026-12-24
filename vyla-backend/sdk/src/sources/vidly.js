import { USER_AGENT, fetchText } from '../utils/helpers.js';

const BASE_URL = 'https://vidly.pro';
const SECRET_KEY = 'vY7#qL2!mZ9@wK4$';

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function decryptSealed(sealed) {
    if (!sealed || typeof sealed !== 'string' || !sealed.startsWith('v1.')) return null;
    try {
        const b64 = sealed.slice(3).replace(/-/g, '+').replace(/_/g, '/');
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        const salt = bytes.subarray(0, 12);
        const ciphertext = bytes.slice(12);

        const keys = [];
        for (let s = 0; s < 4; s++) {
            let n = (0x811c9dc5 ^ (0x9e3779b9 * s)) >>> 0;
            for (let i = 0; i < SECRET_KEY.length; i++) {
                n = Math.imul(n ^ SECRET_KEY.charCodeAt(i), 0x1000193) >>> 0;
            }
            for (let i = 0; i < salt.length; i++) {
                n = Math.imul(n ^ salt[i], 0x1000193) >>> 0;
            }
            keys.push(n);
        }

        let [sKey, nKey, lKey, aKey] = keys;
        let r = 0;

        for (let i = 0; i < ciphertext.length; i++) {
            if ((3 & i) === 0) {
                lKey >>>= 0;
                aKey >>>= 0;
                let e = ((sKey >>>= 0) + (nKey >>>= 0)) | 0;
                sKey = nKey ^ (nKey >>> 9);
                nKey = (lKey + (lKey << 3)) | 0;
                aKey = (aKey + 1) | 0;
                e = (e + aKey) | 0;
                lKey = ((lKey << 21) | (lKey >>> 11)) + e | 0;
                r = e >>> 0;
            }
            ciphertext[i] ^= (r >>> ((3 & i) * 8)) & 255;
        }

        const decodedText = new TextDecoder().decode(ciphertext);
        return JSON.parse(decodedText);
    } catch {
        return null;
    }
}

function extractSealedPayload(html) {
    if (!html) return null;
    const match = html.match(/v1\.[a-zA-Z0-9_-]{100,}/);
    return match ? match[0] : null;
}

function extractToken(html) {
    if (!html) return null;
    const escaped = html.match(/\\"token\\"\s*:\s*\\"([a-z0-9]+\.[A-Za-z0-9_-]{16,})\\"/i);
    if (escaped?.[1]) return escaped[1];
    const plain = html.match(/"token"\s*:\s*"([a-z0-9]+\.[A-Za-z0-9_-]{16,})"/i);
    return plain?.[1] || null;
}

function buildSourcesUrl(id, isTv, s, e, token, provider = '') {
    const params = new URLSearchParams({
        kind: isTv ? 'tv' : 'movie',
        provider,
        t: token,
        tmdb: String(id),
    });
    if (isTv) {
        params.set('s', String(s));
        params.set('e', String(e));
    }
    return `${BASE_URL}/api/sources?${params.toString()}`;
}

async function fetchSourcesData(url, referer) {
    const delays = [0, 1500, 3000];
    for (const delay of delays) {
        if (delay) await new Promise(r => setTimeout(r, delay));
        try {
            const res = await fetch(url, {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: '*/*',
                    Referer: referer,
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                signal: AbortSignal.timeout(10000),
            });
            if (res.status === 503) continue;
            if (!res.ok) return null;
            const text = (await res.text()).trim();
            return decryptSealed(text);
        } catch {
            return null;
        }
    }
    return null;
}

function extractMediaFromThumbs(html) {
    if (!html) return null;
    const match = html.match(/https?:\/\/[^"'\\<>\s]+\/media\/([a-zA-Z0-9_-]+)\/thumbs/i);
    if (match && match[1]) {
        const origin = match[0].split('/media/')[0];
        return `${origin}/media/${match[1]}/index.m3u8`;
    }
    return null;
}

function isInvalidStreamUrl(url) {
    return !url || /tiles|thumbs?|sprite/i.test(url);
}

async function resolveHlsVariants(masterUrl, headers) {
    try {
        const text = await fetchText(masterUrl, {
            headers,
            signal: AbortSignal.timeout(6000),
        });
        if (!text || !text.includes('#EXTM3U') || !text.includes('#EXT-X-STREAM-INF')) {
            return null;
        }

        const baseUrl = masterUrl.substring(0, masterUrl.lastIndexOf('/') + 1);
        const lines = text.split('\n').map(l => l.trim());
        const variants = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.startsWith('#EXT-X-STREAM-INF:')) {
                let quality = 'Auto';
                const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
                if (resMatch) {
                    quality = `${resMatch[1]}p`;
                } else {
                    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
                    if (bwMatch) {
                        const bw = parseInt(bwMatch[1], 10);
                        quality = bw > 3000000 ? '1080p' : bw > 1800000 ? '960p' : bw > 1200000 ? '720p' : bw > 800000 ? '640p' : '480p';
                    }
                }

                const nextLine = lines[i + 1];
                if (nextLine && !nextLine.startsWith('#')) {
                    if (isInvalidStreamUrl(nextLine)) continue;
                    const fullUrl = nextLine.startsWith('http') ? nextLine : `${baseUrl}${nextLine}`;
                    variants.push({ url: fullUrl, quality });
                }
            }
        }

        return variants.length ? variants : null;
    } catch {
        return null;
    }
}

function parseQualityNumber(q) {
    const m = String(q).match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
}

async function collectStreamsFromData(data, allUrls, seen) {
    if (!data || !Array.isArray(data.streams)) return;
    const serverLabel = data.provider?.label || 'Vidly';

    for (const stream of data.streams) {
        const streamUrl = stream?.url;
        if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http') || isInvalidStreamUrl(streamUrl)) {
            continue;
        }

        if (streamUrl.includes('.m3u8')) {
            const variants = await resolveHlsVariants(streamUrl, PLAYBACK_HEADERS);
            if (variants && variants.length) {
                for (const v of variants) {
                    if (seen.has(v.url) || isInvalidStreamUrl(v.url)) continue;
                    seen.add(v.url);

                    allUrls.push({
                        url: v.url,
                        server: `Vidly - ${serverLabel} (${v.quality})`,
                        quality: v.quality,
                        type: 'hls',
                        headers: PLAYBACK_HEADERS,
                    });
                }
                continue;
            }
        }

        if (seen.has(streamUrl) || isInvalidStreamUrl(streamUrl)) continue;
        seen.add(streamUrl);

        let quality = stream.quality ? String(stream.quality).trim() : 'Auto';
        if (/^\d+$/i.test(quality)) quality = `${quality}p`;

        const type = stream.type || (streamUrl.includes('.m3u8')
            ? 'hls'
            : streamUrl.includes('.mpd')
                ? 'dash'
                : 'mp4');

        const labelSuffix = stream.language ? ` (${stream.language})` : '';

        allUrls.push({
            url: streamUrl,
            server: `Vidly - ${serverLabel}${labelSuffix}`,
            quality,
            type,
            headers: PLAYBACK_HEADERS,
        });
    }
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const targetUrl = isTv
        ? `${BASE_URL}/tv/${id}/${s}/${e}`
        : `${BASE_URL}/movie/${id}`;

    try {
        const html = await fetchText(targetUrl, {
            headers: HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!html) return null;

        const allUrls = [];
        const seen = new Set();

        let primaryData = null;
        const sealed = extractSealedPayload(html);
        if (sealed) {
            primaryData = decryptSealed(sealed);
        }

        const token = extractToken(html);
        if (!primaryData && token) {
            primaryData = await fetchSourcesData(
                buildSourcesUrl(id, isTv, s, e, token, ''),
                targetUrl
            );
        }

        if (primaryData) {
            await collectStreamsFromData(primaryData, allUrls, seen);

            if (token && Array.isArray(primaryData.servers) && primaryData.servers.length > 0) {
                const tried = new Set();
                if (primaryData.provider?.id) tried.add(primaryData.provider.id);
                if (Array.isArray(primaryData.failed)) {
                    for (const f of primaryData.failed) {
                        if (f?.id) tried.add(f.id);
                    }
                }

                const extraServers = primaryData.servers.filter(srv => srv?.id && !tried.has(srv.id));
                if (extraServers.length) {
                    const extraResults = await Promise.allSettled(
                        extraServers.map(srv =>
                            fetchSourcesData(
                                buildSourcesUrl(id, isTv, s, e, token, srv.id),
                                targetUrl
                            )
                        )
                    );
                    for (const r of extraResults) {
                        if (r.status === 'fulfilled' && r.value) {
                            await collectStreamsFromData(r.value, allUrls, seen);
                        }
                    }
                }
            }
        }

        if (!allUrls.length) {
            const fallbackMaster = extractMediaFromThumbs(html);
            if (fallbackMaster) {
                const variants = await resolveHlsVariants(fallbackMaster, PLAYBACK_HEADERS);
                if (variants && variants.length) {
                    for (const v of variants) {
                        if (seen.has(v.url) || isInvalidStreamUrl(v.url)) continue;
                        seen.add(v.url);

                        allUrls.push({
                            url: v.url,
                            server: `Vidly - Direct (${v.quality})`,
                            quality: v.quality,
                            type: 'hls',
                            headers: PLAYBACK_HEADERS,
                        });
                    }
                } else if (!seen.has(fallbackMaster) && !isInvalidStreamUrl(fallbackMaster)) {
                    seen.add(fallbackMaster);
                    allUrls.push({
                        url: fallbackMaster,
                        server: 'Vidly - Direct',
                        quality: 'Auto',
                        type: 'hls',
                        headers: PLAYBACK_HEADERS,
                    });
                }
            }
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => parseQualityNumber(b.quality) - parseQualityNumber(a.quality));

        return {
            url: allUrls[0].url,
            headers: allUrls[0].headers,
            allUrls,
        };
    } catch {
        return null;
    }
}