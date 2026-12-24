import { formatStreamResult, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const SITE_URL = 'https://bikiniflix.xyz';
const MEDIA_BASE = 'https://media.bikiniflix.xyz';
const ENDPOINTS = ['source1', 'source2', 'source3', 'source4', 'source5'];

function buildHeaders() {
    return {
        Accept: '*/*',
        'User-Agent': USER_AGENT,
        Origin: SITE_URL,
        Referer: `${SITE_URL}/`,
    };
}

async function fetchBikiniSource(endpoint, type, id, s, e, meta, includeFormat = true) {
    const epPath = type === 'tv' ? `/${s}/${e}` : '';
    const url = new URL(`/${endpoint}/${type}/${id}${epPath}`, MEDIA_BASE);

    if (endpoint === 'source1') {
        if (includeFormat) url.searchParams.set('format', 'png');
        url.searchParams.set('title', meta?.title || '');
        if (meta?.year) url.searchParams.set('year', String(meta.year));
        if (meta?.imdbId) url.searchParams.set('imdb', meta.imdbId);
    }

    try {
        const res = await fetch(url.href, {
            headers: buildHeaders(),
            signal: AbortSignal.timeout(18000),
        });
        if (!res.ok) return null;

        const data = await res.json().catch(() => null);
        if (!data || typeof data.url !== 'string' || !data.url) return null;

        if (data.encoded && data.encoded !== 'none') {
            if (endpoint === 'source1' && includeFormat) {
                return fetchBikiniSource(endpoint, type, id, s, e, meta, false);
            }
            return null;
        }

        const streamUrl = new URL(data.url, MEDIA_BASE).href;
        const quality = typeof data.quality === 'string' && /\d/.test(data.quality)
            ? data.quality
            : 'Auto';

        const subtitles = Array.isArray(data.captions)
            ? data.captions
                .filter(c => c && typeof c.url === 'string' && c.url)
                .map(c => ({
                    url: new URL(c.url, MEDIA_BASE).href,
                    lang: c.language || c.label || 'en',
                    label: c.label || c.language || 'English',
                }))
            : undefined;

        return {
            url: streamUrl,
            server: `BikiniFlix - ${endpoint.replace('source', 'Bikini ')}`,
            quality,
            type: 'hls',
            headers: {
                'User-Agent': USER_AGENT,
                Origin: SITE_URL,
                Referer: `${SITE_URL}/`,
            },
            ...(subtitles?.length ? { subtitles } : {}),
        };
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));

    const results = await Promise.allSettled(
        ENDPOINTS.map(ep => fetchBikiniSource(ep, type, id, s, e, meta, ep === 'source1'))
    );

    const streams = results
        .filter(r => r.status === 'fulfilled' && r.value)
        .map(r => r.value);

    if (!streams.length) return null;

    return formatStreamResult(streams);
}