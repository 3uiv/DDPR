import {
    extractAnchors,
    extractTags,
    fetchPage,
    normText,
    resolveContentMeta,
    stripTags,
    toStreamResult,
} from '../utils/helpers.js';

const BASE = 'https://www.mynimeku.com';
const FILE_RE = /file\.mydriveku\.my\.id\/api\/v1\/(public|private)\/([^/?&]+)/i;
const INDO_RE = /\bsubtitle\s+indonesia\b|\bsub(?:title)?\s*indo(?:nesia)?\b/i;

const headTitle = title => (title || '').trim().split(/\s+-/)[0].replace(/^[\s-:]+|[\s-:]+$/g, '') || (title || '').trim();

function titleOk(post, title, year) {
    const nt = normText(post);
    const short = normText(headTitle(title));
    const words = short.split(/\s+/).filter(w => w.length >= 2);
    if (!words.length) return false;
    let hit = words.every(w => new RegExp(`\\b${w}\\b`).test(nt));
    if (!hit) {
        const compact = short.replace(/[^a-z0-9]+/g, '');
        hit = compact.length >= 8 && nt.replace(/[^a-z0-9]+/g, '').includes(compact);
    }
    if (!hit) return false;
    return words.length === 1 ? (year != null && new RegExp(`\\b${year}\\b`).test(nt)) : true;
}

function seasonOk(post, season) {
    const nth = post.match(/(\d+)(?:st|nd|rd|th)\s+season/i);
    const m = post.match(/season\s*(\d+)/i);
    const n = nth ? Number(nth[1]) : (m ? Number(m[1]) : null);
    return n == null ? season === 1 : n === season;
}

async function searchSeries(title, season, year) {
    const q = headTitle(title);
    const run = async query => {
        const r = await fetchPage(`${BASE}/?s=${encodeURIComponent(query)}`);
        if (!r || !r.ok) return [];
        const seen = new Set();
        const out = [];
        for (const a of extractAnchors(r.text, BASE)) {
            const href = a.href.split('?')[0];
            if (!href.includes('/series/') || seen.has(href) || !a.text) continue;
            seen.add(href);
            if (titleOk(a.text, title, year) && seasonOk(a.text, season)) out.push(href);
        }
        return out;
    };
    const res = await run(q);
    return res.length || q === title ? res : run(title);
}

function extractFiles(html) {
    const h1 = html.match(/<h1[^>]*class="[^"]*(?:entry-title|mynimeku-episode-head__title)[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
    const title = (h1 ? stripTags(h1[1]) : '').replace(INDO_RE, '').replace(/\s+/g, ' ').trim();
    const out = [];
    const seen = new Set();
    for (const a of extractAnchors(html)) {
        const m = a.href.match(FILE_RE);
        if (!m) continue;
        const u = `https://file.mydriveku.my.id/${m[1].toLowerCase()}/${m[2]}`;
        if (seen.has(u)) continue;
        seen.add(u);
        const name = title || a.text || 'download';
        out.push({ url: u, name, tags: ['Indonesian', ...extractTags(name, a.text)] });
    }
    return out;
}

function findEpisodeUrl(html, ep) {
    for (const a of extractAnchors(html, `${BASE}/`)) {
        if (!a.href.includes('/episode/')) continue;
        if (new RegExp(`episode-0*${ep}(?:\\D|$)`, 'i').test(a.href) || new RegExp(`episode\\s*0*${ep}\\b`, 'i').test(a.text)) {
            return a.href;
        }
    }
    return null;
}

export async function getStream(args) {
    const meta = await resolveContentMeta(args);
    if (!meta) return null;
    const { title, year, isTv, s, e } = meta;
    if (isTv && e == null) return null;

    const posts = await searchSeries(title, isTv ? s : 1, year);
    if (!posts.length) return null;

    const r = await fetchPage(posts[0]);
    if (!r || !r.ok) return null;

    if (!isTv) {
        const epUrl = findEpisodeUrl(r.text, 1);
        if (!epUrl) return toStreamResult(extractFiles(r.text), 'Mynimeku');
        const r2 = await fetchPage(epUrl);
        return r2 && r2.ok ? toStreamResult(extractFiles(r2.text), 'Mynimeku') : null;
    }

    const epUrl = findEpisodeUrl(r.text, e);
    if (!epUrl) return null;
    const r2 = await fetchPage(epUrl);
    return r2 && r2.ok ? toStreamResult(extractFiles(r2.text), 'Mynimeku') : null;
}