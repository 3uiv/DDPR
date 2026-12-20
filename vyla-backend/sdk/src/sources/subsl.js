import {
    extractTags,
    fetchPage,
    formatBytes,
    normText,
    resolveContentMeta,
    toStreamResult,
} from '../utils/helpers.js';

const SITE = 'https://subsl.top';
let cachedApi = null;

async function getApiBase() {
    if (cachedApi) return cachedApi;
    const r = await fetchPage(SITE);
    if (!r || !r.ok) return null;
    const chunks = [...new Set(r.text.match(/\/_next\/static\/chunks\/[^"']+\.js/g) || [])];
    for (const ch of chunks) {
        const js = await fetchPage(`${SITE}${ch}`);
        if (!js || !js.ok) continue;
        const m1 = js.text.match(/let r="(https:\/\/[^"]+)",a=\{getTrendingMovies/);
        if (m1) {
            cachedApi = m1[1].replace(/\/$/, '');
            return cachedApi;
        }
        const m2 = js.text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m2) {
            cachedApi = m2[0].replace(/\/$/, '');
            return cachedApi;
        }
    }
    return null;
}

async function headSize(url) {
    try {
        const h = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
        const cl = h.headers.get('content-length');
        return cl && /^\d+$/.test(cl) ? formatBytes(Number(cl)) : '';
    } catch {
        return '';
    }
}

export async function getStream(args) {
    const meta = await resolveContentMeta(args);
    if (!meta) return null;
    const { title, year, tmdbId, imdbId, isTv, s, e } = meta;
    if (isTv && e == null) return null;

    const api = await getApiBase();
    if (!api) return null;

    const wt = normText(title);
    if (!isTv) {
        const r = await fetchPage(`${api}/movies/search/?title=${encodeURIComponent(title)}`);
        if (!r || !r.ok) return null;
        let movies = [];
        try {
            movies = JSON.parse(r.text)?.movies || [];
        } catch {
            return null;
        }
        const movie =
            movies.find(m => imdbId && (m.imdb_code || '').toLowerCase() === imdbId.toLowerCase()) ||
            movies.find(m => normText(m.title) === wt && (!year || String(m.year) === String(year))) ||
            movies.find(m => normText(m.title).includes(wt) && (!year || String(m.year) === String(year)));
        if (!movie) return null;
        const out = [];
        for (const link of movie.movie_links || []) {
            if (!link?.url) continue;
            const name = `${title} ${link.quality || ''}`.trim();
            const sz = await headSize(link.url);
            out.push({ url: link.url, name, tags: extractTags(name, sz) });
        }
        return toStreamResult(out, 'SubSL');
    }

    const r = await fetchPage(`${api}/tvshows/search/?title=${encodeURIComponent(title)}`);
    if (!r || !r.ok) return null;
    let shows = [];
    try {
        shows = JSON.parse(r.text)?.tv_shows || [];
    } catch {
        return null;
    }
    const show =
        shows.find(sh => {
            const code = (sh.imdb_code || '').toLowerCase();
            return (imdbId && code === imdbId.toLowerCase()) || (tmdbId && (code === `tv${tmdbId}` || code === String(tmdbId)));
        }) || shows.find(sh => normText(sh.title) === wt && (!year || String(sh.year) === String(year)));
    if (!show) return null;

    let seasons = show.seasons || [];
    if (!seasons.length && show.id) {
        const r2 = await fetchPage(`${api}/tvshows/${show.id}`);
        if (r2 && r2.ok) {
            try {
                seasons = JSON.parse(r2.text)?.seasons || [];
            } catch { }
        }
    }
    for (const sea of seasons) {
        if (Number(sea.season_number || 0) !== s) continue;
        const ep = (sea.episodes || []).find(epItem => Number(epItem.episode_number || 0) === e);
        if (ep?.video_link) {
            const name = `${title} S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;
            const sz = await headSize(ep.video_link);
            return toStreamResult([{ url: ep.video_link, name, tags: extractTags(name, sz) }], 'SubSL');
        }
    }
    return null;
}