import {
    extractAnchors,
    extractTags,
    fetchPage,
    resolveContentMeta,
    toStreamResult,
} from '../utils/helpers.js';

const BASE = 'https://tattooin.ru';
const ROOT = `${BASE}/ftp/upload/`;
const VIDEO_EXT = /\.(mkv|mp4|avi|m4v|ts|iso|m2ts)$/i;
const SKIP_FILE = /(^|[._-])sample([._-]|$)/i;
const NEXT_RE = /^(?:(?:19|20)\d{2}|s\d{1,2}(?:e\d{1,3})?|\d{1,2}x\d{2,3}|\d{3,4}p|4k|uhd|hdr\d*|sdr|hlg|dv|dovi?|web|webdl|webrip|bluray|blu|bdrip|brrip|bdremux|remux|hdtv|hdrip|x265|x264|h265|h264|hevc|avc|av1|season|complete|extended|uncut|hybrid|proper|repack|truehd|atmos|dts)$/;

const tok = s => decodeURIComponent(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);

function titleHit(name, title, year, needYear) {
    const want = tok(title);
    const have = tok(name);
    if (!want.length || have.length < want.length) return false;
    if (needYear && year && !have.includes(String(year))) return false;
    const yearOk = !year || have.includes(String(year));
    for (let i = 0; i <= have.length - want.length; i++) {
        if (!want.every((w, j) => have[i + j] === w)) continue;
        if (i && !NEXT_RE.test(have[i - 1])) continue;
        if (i + want.length >= have.length || NEXT_RE.test(have[i + want.length]) || (year != null && yearOk)) return true;
    }
    return false;
}

function getSeasons(name) {
    const set = new Set();
    for (const m of name.matchAll(/(?:^|[^a-z0-9])s(\d{1,2})(?!\d)/gi)) set.add(Number(m[1]));
    for (const m of name.matchAll(/season\s*(\d{1,2})\b/gi)) set.add(Number(m[1]));
    return set;
}

function isSingleEp(name) {
    if (/s\d{1,2}[\s._-]*e\d{1,3}[\s._-]*(?:-|–|to)[\s._-]*e?\d/i.test(name)) return false;
    return /s\d{1,2}[\s._-]*e\d{1,3}/i.test(name) || /(?<![a-z0-9])\d{1,2}x\d{2,3}(?![a-z0-9])/i.test(name);
}

async function fetchDir(url) {
    const r = await fetchPage(url);
    if (!r || r.status !== 200) return [];
    const base = url.endsWith('/') ? url : `${url}/`;
    const seen = new Set();
    const out = [];
    for (const a of extractAnchors(r.text, base)) {
        if (a.text === '..' || a.text === 'Parent Directory' || a.href.includes('?') || a.href.includes('/_h5ai/')) continue;
        if (a.href.length <= base.length || seen.has(a.href)) continue;
        seen.add(a.href);
        const name = a.text || decodeURIComponent(a.href.replace(/\/$/, '').split('/').pop() || '');
        out.push({ name, url: a.href, isDir: a.href.endsWith('/') });
    }
    return out;
}

export async function getStream(args) {
    const meta = await resolveContentMeta(args);
    if (!meta) return null;
    const { title, year, isTv, s, e } = meta;

    const rootEntries = await fetchDir(ROOT);
    const hits = rootEntries.filter(it => {
        if (!titleHit(it.name, title, year, !isTv && year != null)) return false;
        const seas = getSeasons(it.name);
        if (!isTv) return seas.size === 0;
        if (seas.size && !seas.has(s)) return false;
        return seas.size > 0 || it.isDir;
    });

    const out = [];
    const isVideo = n => VIDEO_EXT.test(n) && !SKIP_FILE.test(n);
    const epHit = n => new RegExp(`(?:^|[^a-z0-9])(?:s0*${s}[\\s._-]*e0*${e}|0*${s}x0*${e})(?:[^a-z0-9]|$)`, 'i').test(n);

    for (const h of hits) {
        const files = h.isDir ? (await fetchDir(h.url)).filter(x => !x.isDir && isVideo(x.name)) : (isVideo(h.name) ? [h] : []);
        for (const f of files) {
            if (isTv && e == null && isSingleEp(f.name)) continue;
            if (isTv && e != null && !epHit(f.name)) continue;
            out.push({ url: f.url, name: f.name, tags: extractTags(f.name) });
        }
    }

    return toStreamResult(out, 'Tattooin');
}