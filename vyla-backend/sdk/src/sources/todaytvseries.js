import {
    extractAnchors,
    extractTags,
    fetchPage,
    normText,
    resolveContentMeta,
    toStreamResult,
} from '../utils/helpers.js';

const BASE = 'https://www.todaytvseries1.com';

async function searchSeries(title) {
    const r = await fetchPage(`${BASE}/search-series?tmpl=raw&type=json&searchphrase=all&searchword=${encodeURIComponent(title)}`, {
        headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
    }, 25000);
    if (r && r.status === 200) {
        try {
            const results = JSON.parse(r.text)?.results || [];
            const items = results
                .filter(row => row.url && row.title)
                .map(row => ({ title: row.title.trim(), url: new URL(row.url, `${BASE}/`).href }));
            if (items.length) return items;
        } catch { }
    }
    for (const q of [title, `"${title}"`]) {
        const r2 = await fetchPage(`${BASE}/search-series?searchword=${encodeURIComponent(q)}&searchphrase=all`, {}, 25000);
        if (!r2 || r2.status !== 200) continue;
        const seen = new Set();
        const out = [];
        for (const a of extractAnchors(r2.text, `${BASE}/`)) {
            if (!a.href.includes('/tv-series/') || !a.text || seen.has(a.href)) continue;
            seen.add(a.href);
            out.push({ title: a.text, url: a.href });
        }
        if (out.length) return out;
    }
    return [];
}

export async function getStream(args) {
    const meta = await resolveContentMeta(args);
    if (!meta || !meta.isTv || meta.e == null) return null;
    const { title, s, e } = meta;

    const items = await searchSeries(title);
    if (!items.length) return null;
    const wt = normText(title);
    const url =
        items.find(it => normText(it.title) === wt)?.url ||
        items.find(it => {
            const nt = normText(it.title);
            return nt.includes(wt) || wt.includes(nt) || wt.split(/\s+/).some(w => w.length > 2 && nt.includes(w));
        })?.url;
    if (!url) return null;

    const r = await fetchPage(url, {}, 25000);
    if (!r || r.status !== 200 || r.text.includes('Just a moment')) return null;

    const secMatch = r.text.match(new RegExp(`Download\\s+Season\\s*0*${s}\\s*</h[0-9]>([\\s\\S]*?)(?=Download\\s+Season\\s*\\d+\\s*</h[0-9]>|$)`, 'i'));
    const chunk = secMatch ? secMatch[1] : r.text;

    const out = [];
    const seen = new Set();
    for (const row of chunk.matchAll(/cell2">\s*(S\d+E\d+)\s*<\/div>[\s\S]*?href="(https?:\/\/[^"]+)"/gi)) {
        if (!new RegExp(`S0*${s}E0*${e}\\b`, 'i').test(row[1]) || seen.has(row[2])) continue;
        seen.add(row[2]);
        const fname = decodeURIComponent(row[2].replace(/\/$/, '').split('/').pop() || '');
        const name = fname && fname.includes('.') ? fname : row[1];
        out.push({ url: row[2], name, tags: extractTags(name, row[2], row[0]) });
    }

    if (!out.length) {
        for (const a of extractAnchors(chunk)) {
            if (!a.href.startsWith('http') || !new RegExp(`S0*${s}E0*${e}\\b`, 'i').test(a.href) || seen.has(a.href)) continue;
            seen.add(a.href);
            const fname = decodeURIComponent(a.href.replace(/\/$/, '').split('/').pop() || '');
            out.push({ url: a.href, name: fname, tags: extractTags(fname, a.href) });
        }
    }

    return toStreamResult(out, 'TodayTVSeries');
}