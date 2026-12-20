import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const SITE_URL = 'https://bikiniflix.xyz';
const MEDIA_BASE = 'https://media.bikiniflix.xyz';

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const epPath = isTv ? `/${encodeURIComponent(s)}/${encodeURIComponent(e)}` : '';
    const endpoint = `${MEDIA_BASE}/source4/${type}/${encodeURIComponent(id)}${epPath}`;

    const headers = {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
        Origin: SITE_URL,
        Referer: `${SITE_URL}/`,
    };

    try {
        const res = await fetch(endpoint, {
            headers,
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;

        const data = await res.json();
        if (!data?.url || typeof data.url !== 'string') return null;

        const streamUrl = new URL(data.url, MEDIA_BASE).href;
        const quality = typeof data.quality === 'string' && /\d/.test(data.quality)
            ? data.quality
            : 'Auto';

        return formatStreamResult([{
            url: streamUrl,
            server: 'BikiniFlix',
            quality,
            type: 'hls',
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${SITE_URL}/`,
                Origin: SITE_URL,
            },
        }]);
    } catch {
        return null;
    }
}