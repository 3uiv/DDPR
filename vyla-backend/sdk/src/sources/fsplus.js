import { extractAnchors, formatStreamResult, getTmdbMetadata, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://fs.plus.net.bd';
const VIDEO_RE = /\.(mp4|mkv|m4v|webm|avi|mov|ts)$/i;
const SKIP_DIR_RE = /^(?:extras|featurettes|samples|sample|trailers|trailer|bonus)$/i;
const NOISE_RE = /\b(2160p|4k|1080p|720p|576p|540p|480p|360p|8k|bluray|blu.?ray|web.?dl|web.?rip|hdtv|hdrip|brrip|dvdrip|x264|x265|h264|h265|hevc|av1|aac|dts|proper|repack|extended|remastered)\b.*$/i;
const DIR_TTL = 1800000;
const DIR_CACHE_LIMIT = 2000;

const dirCache = new Map();
const dirInflight = new Map();

function cleanName(s) {
    let str = decodeURIComponent(String(s || ''));
    str = str.replace(/\.[a-z0-9]{2,5}$/i, '');
    str = str.replace(/\[tmdb[-_ ]?\d+\]/gi, ' ');
    str = str.replace(/[\[\](){}]/g, ' ');
    str = str.replace(/[._]+/g, ' ');
    return str.replace(/\s+/g, ' ').trim().replace(/^[ -_.]+|[ -_.]+$/g, '');
}

function normName(s) {
    return cleanName(s)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');
}

function extractTmdbId(s) {
    const m = decodeURIComponent(String(s || '')).match(/\[tmdb[-_ ]?(\d+)\]/i);
    return m ? m[1] : '';
}

function extractTitleYear(s) {
    let raw = decodeURIComponent(String(s || ''));
    raw = raw.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\[tmdb[-_ ]?\d+\]/gi, ' ');

    let year = null;
    const parenMatches = [...raw.matchAll(/\(\s*((?:19|20)\d{2})\s*\)/g)];
    if (parenMatches.length) {
        const last = parenMatches[parenMatches.length - 1];
        year = parseInt(last[1], 10);
        raw = raw.slice(0, last.index) + ' ' + raw.slice(last.index + last[0].length);
    }

    let str = cleanName(raw);
    str = str.replace(/\s*tmdb[-_ ]?\d+/gi, ' ');

    if (!year) {
        const allYears = [...str.matchAll(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)];
        if (allYears.length > 1 || (allYears.length === 1 && allYears[0].index > 0)) {
            const last = allYears[allYears.length - 1];
            year = parseInt(last[0], 10);
            str = str.slice(0, last.index) + ' ' + str.slice(last.index + last[0].length);
        }
    }

    str = str.replace(NOISE_RE, '').replace(/\s+/g, ' ').trim().replace(/^[ -_.]+|[ -_.]+$/g, '');
    return { title: str, year };
}

function extractQuality(name) {
    const m = String(name || '').match(/\b(2160p|4k|1440p|1080p|720p|576p|540p|480p|360p)\b/i);
    if (!m) return 'Auto';
    return m[1].toLowerCase() === '4k' ? '2160p' : m[1].toLowerCase();
}

function getQualityWeight(quality) {
    const s = String(quality || '').toLowerCase();
    if (s.includes('2160') || s.includes('4k')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080')) return 1080;
    if (s.includes('720')) return 720;
    if (s.includes('576')) return 576;
    if (s.includes('540')) return 540;
    if (s.includes('480')) return 480;
    if (s.includes('360')) return 360;
    const m = s.match(/(\d{3,4})p/i);
    return m ? parseInt(m[1], 10) : 1;
}

async function fetchDir(url) {
    const cached = dirCache.get(url);
    if (cached && Date.now() - cached.ts < DIR_TTL) {
        return cached;
    }
    if (dirInflight.has(url)) {
        return dirInflight.get(url);
    }

    const task = (async () => {
        try {
            const res = await fetch(url, {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'text/html,*/*;q=0.8',
                },
                signal: AbortSignal.timeout(15000),
            });
            if (!res.ok) return { dirs: [], files: [] };
            const html = await res.text();
            const current = new URL(res.url || url);
            const currentPath = current.pathname;

            const anchors = extractAnchors(html, current.href);
            const dirs = [];
            const files = [];
            const seen = new Set();

            for (const a of anchors) {
                if (!a.href || seen.has(a.href)) continue;
                let parsed;
                try {
                    parsed = new URL(a.href);
                } catch {
                    continue;
                }
                if (parsed.origin !== BASE_URL || parsed.search) continue;
                if (parsed.pathname.length <= currentPath.length || !parsed.pathname.startsWith(currentPath)) continue;

                const name = decodeURIComponent(parsed.pathname.replace(/\/+$/, '').split('/').pop() || '');
                if (!name || name.startsWith('.')) continue;

                seen.add(a.href);
                if (parsed.pathname.endsWith('/')) {
                    if (!SKIP_DIR_RE.test(name)) {
                        dirs.push({ name, url: a.href });
                    }
                } else if (VIDEO_RE.test(name)) {
                    files.push({ name, url: a.href });
                }
            }

            const result = { dirs, files, ts: Date.now() };
            dirCache.set(url, result);
            while (dirCache.size > DIR_CACHE_LIMIT) {
                dirCache.delete(dirCache.keys().next().value);
            }
            return result;
        } catch {
            return { dirs: [], files: [] };
        } finally {
            dirInflight.delete(url);
        }
    })();

    dirInflight.set(url, task);
    return task;
}

function matchesTitleYear(itemName, targetNorms, targetYear, id) {
    const itemTmdb = extractTmdbId(itemName);
    if (itemTmdb && String(itemTmdb) === String(id)) {
        return { matched: true, exactTmdb: true };
    }

    const { title, year } = extractTitleYear(itemName);
    const norm = normName(title);
    if (!norm || !targetNorms.has(norm)) {
        return { matched: false, exactTmdb: false };
    }

    if (targetYear && year && Math.abs(year - targetYear) > 1) {
        return { matched: false, exactTmdb: false };
    }

    return { matched: true, exactTmdb: false };
}

function yearMatchesBucket(dirName, targetYear) {
    const trimmed = dirName.trim();
    const single = trimmed.match(/^((?:19|20)\d{2})$/);
    if (single) {
        if (!targetYear) return true;
        return Math.abs(parseInt(single[1], 10) - targetYear) <= 1;
    }
    const range = trimmed.match(/^((?:19|20)\d{2})[-_]((?:19|20)\d{2})$/);
    if (range) {
        if (!targetYear) return true;
        const start = parseInt(range[1], 10);
        const end = parseInt(range[2], 10);
        return targetYear >= start - 1 && targetYear <= end + 1;
    }
    return false;
}

function isYearOrRangeBucket(dirName) {
    const trimmed = dirName.trim();
    return /^(?:19|20)\d{2}$/.test(trimmed) || /^(?:19|20)\d{2}[-_](?:19|20)\d{2}$/.test(trimmed);
}

async function collectVideosFromDir(dirUrl, depth = 0) {
    const { dirs, files } = await fetchDir(dirUrl);
    const out = [...files];
    if (!out.length && depth < 1 && dirs.length) {
        const subResults = await Promise.all(dirs.map(d => collectVideosFromDir(d.url, depth + 1)));
        for (const sub of subResults) out.push(...sub);
    }
    return out;
}

async function findMovieStreams(id, targetNorms, targetYear) {
    const root = await fetchDir(`${BASE_URL}/Movies/`);
    if (!root.dirs.length) return [];

    const catListings = await Promise.all(root.dirs.map(async cat => ({
        cat,
        listing: await fetchDir(cat.url),
    })));

    const matchedDirs = [];
    const matchedFiles = [];
    const bucketUrls = [];

    for (const { listing } of catListings) {
        for (const f of listing.files) {
            const m = matchesTitleYear(f.name, targetNorms, targetYear, id);
            if (m.matched) matchedFiles.push({ ...f, exactTmdb: m.exactTmdb });
        }
        for (const d of listing.dirs) {
            if (isYearOrRangeBucket(d.name)) {
                if (yearMatchesBucket(d.name, targetYear)) {
                    bucketUrls.push(d.url);
                }
            } else {
                const m = matchesTitleYear(d.name, targetNorms, targetYear, id);
                if (m.matched) {
                    matchedDirs.push({ ...d, exactTmdb: m.exactTmdb });
                } else if (/^unknown$/i.test(d.name.trim())) {
                    bucketUrls.push(d.url);
                }
            }
        }
    }

    if (bucketUrls.length) {
        const bucketListings = await Promise.all(bucketUrls.map(u => fetchDir(u)));
        for (const listing of bucketListings) {
            for (const f of listing.files) {
                const m = matchesTitleYear(f.name, targetNorms, targetYear, id);
                if (m.matched) matchedFiles.push({ ...f, exactTmdb: m.exactTmdb });
            }
            for (const d of listing.dirs) {
                const m = matchesTitleYear(d.name, targetNorms, targetYear, id);
                if (m.matched) matchedDirs.push({ ...d, exactTmdb: m.exactTmdb });
            }
        }
    }

    const dirVideos = await Promise.all(matchedDirs.map(d => collectVideosFromDir(d.url)));
    const allFiles = [...matchedFiles, ...dirVideos.flat()];

    const seen = new Set();
    const out = [];
    for (const f of allFiles) {
        if (seen.has(f.url)) continue;
        seen.add(f.url);
        const quality = extractQuality(f.name);
        out.push({
            url: f.url,
            server: `FSPlus - ${quality}`,
            quality,
            type: 'mp4',
            headers: {
                'User-Agent': USER_AGENT,
            },
        });
    }
    return out;
}

function matchSeasonDir(dirName, targetSeason) {
    const clean = decodeURIComponent(dirName).trim();
    if (targetSeason === 0) {
        return /\bspecials?\b/i.test(clean) || /\b(?:season|series)\s*0+\b/i.test(clean) || /^s0+$/i.test(clean);
    }
    const m = clean.match(/\b(?:season|series)\s*0*(\d+)\b/i) || clean.match(/^s0*(\d+)$/i);
    return m ? parseInt(m[1], 10) === targetSeason : false;
}

function matchEpisodeFile(fileName, targetSeason, targetEpisode, insideSeasonFolder) {
    const name = decodeURIComponent(fileName);
    const seMatch = name.match(/(?:^|[\s._\-\[])[Ss](\d{1,2})[\s._\-]*[Ee](\d{1,3})(?!\d)/)
        || name.match(/\b(?:season|series)\s*(\d{1,2})\D{0,8}(?:episode|ep)\s*(\d{1,3})\b/i);

    if (seMatch) {
        return parseInt(seMatch[1], 10) === targetSeason && parseInt(seMatch[2], 10) === targetEpisode;
    }

    if (insideSeasonFolder) {
        const epOnly = name.match(/\b(?:episode|ep)\s*0*(\d{1,3})\b/i) || name.match(/(?:^|[\s._\-])(\d{1,3})(?=[\s._\-]|$)/);
        if (epOnly) {
            return parseInt(epOnly[1], 10) === targetEpisode;
        }
    }

    return false;
}

async function findTvStreams(id, s, e, targetNorms, targetYear) {
    const root = await fetchDir(`${BASE_URL}/TV-Series/`);
    if (!root.dirs.length) return [];

    const catListings = await Promise.all(root.dirs.map(cat => fetchDir(cat.url)));
    const exactTmdbShows = [];
    const titleShows = [];

    for (const listing of catListings) {
        for (const d of listing.dirs) {
            const m = matchesTitleYear(d.name, targetNorms, targetYear, id);
            if (!m.matched) continue;
            if (m.exactTmdb) exactTmdbShows.push(d);
            else titleShows.push(d);
        }
    }

    const matchedShows = exactTmdbShows.length ? exactTmdbShows : titleShows;
    if (!matchedShows.length) return [];

    const targetS = Number(s);
    const targetE = Number(e);
    const candidateFiles = [];

    await Promise.all(matchedShows.map(async show => {
        const showListing = await fetchDir(show.url);

        for (const f of showListing.files) {
            if (matchEpisodeFile(f.name, targetS, targetE, false)) {
                candidateFiles.push(f);
            }
        }

        const seasonDirs = showListing.dirs.filter(d => matchSeasonDir(d.name, targetS));
        if (seasonDirs.length) {
            const seasonListings = await Promise.all(seasonDirs.map(sd => fetchDir(sd.url)));
            for (const sl of seasonListings) {
                for (const f of sl.files) {
                    if (matchEpisodeFile(f.name, targetS, targetE, true)) {
                        candidateFiles.push(f);
                    }
                }
                if (!sl.files.length && sl.dirs.length) {
                    const nested = await Promise.all(sl.dirs.map(nd => fetchDir(nd.url)));
                    for (const nl of nested) {
                        for (const f of nl.files) {
                            if (matchEpisodeFile(f.name, targetS, targetE, true)) {
                                candidateFiles.push(f);
                            }
                        }
                    }
                }
            }
        }
    }));

    const seen = new Set();
    const out = [];
    for (const f of candidateFiles) {
        if (seen.has(f.url)) continue;
        seen.add(f.url);
        const quality = extractQuality(f.name);
        out.push({
            url: f.url,
            server: `FSPlus - ${quality}`,
            quality,
            type: 'mp4',
            headers: {
                'User-Agent': USER_AGENT,
            },
        });
    }
    return out;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
    const targetNorms = new Set((meta?.titles || []).map(normName).filter(Boolean));
    if (!targetNorms.size && !id) return null;

    const streams = isTv
        ? await findTvStreams(id, s, e, targetNorms, meta?.year || null)
        : await findMovieStreams(id, targetNorms, meta?.year || null);

    if (!streams.length) return null;

    streams.sort((a, b) => getQualityWeight(b.quality) - getQualityWeight(a.quality));

    return formatStreamResult(streams);
}