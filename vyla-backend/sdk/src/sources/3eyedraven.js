import { getTmdbMetadata, getUA, resolveTmdbKey, slugify } from '../utils/helpers.js';

const BASE_URL = 'https://3eyedraven.watch';
const API_BASE = 'https://3eyedraven.watch/api';

function absolute(url) {
    if (!url) return '';
    if (/^https?:\/\//.test(url)) return url;
    return `${BASE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);

    const meta = await getTmdbMetadata(id, isTv, apiKey);
    const title = meta?.title;
    if (!title) return null;

    const identifier = `${slugify(title)}-${id}`;
    const url = isTv
        ? `${API_BASE}/stream/${identifier}?season=${s}&episode=${e}`
        : `${API_BASE}/stream/${identifier}`;

    const headers = {
        'User-Agent': getUA(),
        Accept: 'application/json',
        Referer: `${BASE_URL}/`,
        Origin: BASE_URL,
    };

    try {
        const res = await fetch(url, {
            headers,
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return null;

        const data = await res.json();
        const stream = data?.stream;
        if (!stream?.url) return null;

        const streamUrl = absolute(stream.url);
        if (!/^https?:\/\//.test(streamUrl)) return null;

        const allUrls = [{
            url: streamUrl,
            headers,
            server: '3eyedraven',
            quality: '1080p',
            type: stream.format === 'hls' ? 'hls' : 'mp4',
            skipProxy: true,
        }];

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