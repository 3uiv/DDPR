import {
    extractTags,
    fetchPage,
    formatBytes,
    normText,
    resolveContentMeta,
    toStreamResult,
} from '../utils/helpers.js';

const SITE = 'https://subsl.top';
const API_TTL_MS = 10 * 60 * 1000;

let cachedApi = null;
let cachedAt = 0;

function extractChunkPaths(html) {
    if (!html) return [];
    const paths = new Set();
    const re = /(?:\/_next\/)?static\/chunks\/[A-Za-z0-9_/%.-]+\.js/g;
    let m;
    while ((m = re.exec(html)) !== null) {
        const clean = m[0].startsWith('/_next/') ? m[0] : `/_next/${m[0]}`;
        paths.add(clean);
    }
    return [...paths];
}

function extractApiUrlFromText(text) {
    if (!text) return null;
    const cf = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (cf) return cf[0].replace(/\/$/, '');
    const m1 = text.match(/["'](https:\/\/[^"']+)["'][^;]{0,80}getTrendingMovies/);
    if (m1) return m1[1].replace(/\/$/, '');
    return null;
}

async function getApiBase(forceRefresh = false) {
    if (!forceRefresh && cachedApi && Date.now() - cachedAt < API_TTL_MS) {
        return cachedApi;
    }

    const pages = [`${SITE}/search`, SITE, `${SITE}/movies`, `${SITE}/tvshows`];
    const visitedChunks = new Set();

    for (const pageUrl of pages) {
        const r = await fetchPage(pageUrl);
        if (!r || !r.ok || !r.text) continue;

        const direct = extractApiUrlFromText(r.text);
        if (direct) {
            cachedApi = direct;
            cachedAt = Date.now();
            return cachedApi;
        }

        const chunks = extractChunkPaths(r.text).filter(ch => !visitedChunks.has(ch));
        for (const ch of chunks) visitedChunks.add(ch);

        const ordered = chunks.sort((a, b) => {
            const score = p => (/app\/|search|page-|layout-/.test(p) ? 0 : 1);
            return score(a) - score(b);
        });

        for (let i = 0; i < ordered.length; i += 6) {
            const batch = ordered.slice(i, i + 6);
            const results = await Promise.allSettled(
                batch.map(async ch => {
                    const js = await fetchPage(`${SITE}${ch}`);
                    if (!js || !js.ok || !js.text) return null;
                    return extractApiUrlFromText(js.text);
                })
            );
            for (const res of results) {
                if (res.status === 'fulfilled' && res.value) {
                    cachedApi = res.value;
                    cachedAt = Date.now();
                    return cachedApi;
                }
            }
        }
    }

    return null;
}

async function fetchApiJson(path, apiHeaders) {
    let api = await getApiBase(false);
    if (!api) return null;

    let res = await fetchPage(`${api}${path}`, { headers: apiHeaders });
    if (!res || !res.ok) {
        cachedApi = null;
        api = await getApiBase(true);
        if (!api) return null;
        res = await fetchPage(`${api}${path}`, { headers: apiHeaders });
        if (!res || !res.ok) return null;
    }

    try {
        return JSON.parse(res.text);
    } catch {
        return null;
    }
}

async function headSize(url) {
    try {
        const h = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
        const cl = h.headers.get('content-length');
        return cl && /^\d+$/.test(cl) ? formatBytes(Number(cl)) : '';
    } catch {
        return '';
    }
}

function yearMatches(itemYear, targetYear, tolerance = 0) {
    if (!targetYear || !itemYear) return true;
    return Math.abs(Number(itemYear) - Number(targetYear)) <= tolerance;
}

export async function getStream(args) {
    const meta = await resolveContentMeta(args);
    if (!meta) return null;
    const { title, year, tmdbId, imdbId, isTv, s, e } = meta;
    if (isTv && e == null) return null;

    const apiHeaders = {
        Accept: '*/*',
        Origin: SITE,
        Referer: `${SITE}/`,
    };

    const wt = normText(title);

    if (!isTv) {
        const data = await fetchApiJson(
            `/movies/search/?title=${encodeURIComponent(title)}&genre=all&skip=0&limit=10`,
            apiHeaders
        );
        const movies = Array.isArray(data?.movies) ? data.movies : [];
        if (!movies.length) return null;

        const movie =
            movies.find(m => imdbId && (m.imdb_code || '').toLowerCase() === imdbId.toLowerCase()) ||
            movies.find(m => normText(m.title) === wt && yearMatches(m.year, year, 0)) ||
            movies.find(m => normText(m.title) === wt && yearMatches(m.year, year, 1)) ||
            movies.find(m => normText(m.title).includes(wt) && yearMatches(m.year, year, 1));
        if (!movie) return null;

        const out = [];
        for (const link of movie.movie_links || []) {
            if (!link?.url || typeof link.url !== 'string' || !link.url.startsWith('http')) continue;
            const name = `${title} ${link.quality || ''}`.trim();
            const sz = await headSize(link.url);
            out.push({ url: link.url, name, tags: extractTags(name, movie.subtitles || '', sz) });
        }
        return toStreamResult(out, 'SubSL');
    }

    const data = await fetchApiJson(
        `/tvshows/search/?title=${encodeURIComponent(title)}&genre=all&skip=0&limit=10`,
        apiHeaders
    );
    const shows = Array.isArray(data?.tv_shows) ? data.tv_shows : [];
    if (!shows.length) return null;

    const show =
        shows.find(sh => {
            const code = (sh.imdb_code || '').toLowerCase();
            return (imdbId && code === imdbId.toLowerCase()) || (tmdbId && (code === `tv${tmdbId}` || code === String(tmdbId)));
        }) ||
        shows.find(sh => normText(sh.title) === wt && yearMatches(sh.year, year, 0)) ||
        shows.find(sh => normText(sh.title) === wt && yearMatches(sh.year, year, 1)) ||
        shows.find(sh => normText(sh.title).includes(wt) && yearMatches(sh.year, year, 1));
    if (!show) return null;

    let seasons = Array.isArray(show.seasons) ? show.seasons : [];
    if (!seasons.length && show.id) {
        const detail = await fetchApiJson(`/tvshows/${encodeURIComponent(show.id)}`, apiHeaders);
        if (Array.isArray(detail?.seasons)) seasons = detail.seasons;
    }

    for (const sea of seasons) {
        if (Number(sea.season_number || 0) !== Number(s)) continue;
        const ep = (sea.episodes || []).find(epItem => Number(epItem.episode_number || 0) === Number(e));
        if (ep?.video_link && typeof ep.video_link === 'string' && ep.video_link.startsWith('http')) {
            const name = `${title} S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
            const sz = await headSize(ep.video_link);
            return toStreamResult([{
                url: ep.video_link,
                name,
                tags: extractTags(name, ep.subtitles || '', sz),
            }], 'SubSL');
        }
    }

    return null;
}