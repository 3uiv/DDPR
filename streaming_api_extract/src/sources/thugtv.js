import { USER_AGENT, fetchJson } from '../utils/helpers.js';

const BASE_URL = 'https://thugtv.st';
const API_BASE = 'https://thugtv.st/api';

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;
    const path = isTv
        ? `/stream/direct/prime/tv/${id}/${s}/${e}`
        : `/stream/direct/prime/movie/${id}`;
    const mainUrl = `${API_BASE}${path}`;

    const headers = {
        Accept: '*/*',
        Referer: `${BASE_URL}/`,
        Origin: BASE_URL,
        'User-Agent': USER_AGENT,
    };

    try {
        const res = await fetchJson(mainUrl, {
            headers,
            signal: AbortSignal.timeout(10000),
        });

        if (!res) return null;

        const allUrls = [];

        if (res.source?.url && res.source.url.startsWith('http')) {
            allUrls.push({
                url: res.source.url,
                server: `ThugTV - ${res.source.name || res.source.label || 'Prime'}`,
                quality: res.source.quality || 'Auto',
                type: res.source.url.includes('.m3u8') ? 'hls' : 'mp4',
                headers: {
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                },
            });
        }

        if (res.url && res.url.startsWith('http')) {
            allUrls.push({
                url: res.url,
                server: `ThugTV - ${res.quality || 'Auto'}`,
                quality: res.quality || 'Auto',
                type: res.url.includes('.m3u8') ? 'hls' : 'mp4',
                headers: {
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                },
            });
        }

        if (Array.isArray(res.sources) && res.sources.length > 0) {
            for (const src of res.sources) {
                if (src.type === 'embed') continue;

                if (src.url && src.url.startsWith('http')) {
                    allUrls.push({
                        url: src.url,
                        server: `ThugTV - ${src.name || src.label || 'Direct'} (${src.quality || 'Auto'})`,
                        quality: src.quality || 'Auto',
                        type: src.url.includes('.m3u8') ? 'hls' : 'mp4',
                        headers: {
                            Referer: `${BASE_URL}/`,
                            Origin: BASE_URL,
                        },
                    });
                }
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