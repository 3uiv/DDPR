import {
    extractAnchors,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    stripTags,
} from '../utils/helpers.js';

const SEEDS = [
    'https://vegamoviez.cv/',
    'https://1vegamovies.fit/',
    'https://vegamovies.im',
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const FASTDL_RE = /https?:\/\/fastdl\.[a-z]{2,10}\/embed(?:\.php)?\?download=[A-Za-z0-9_\-]+/gi;
const NEXDRIVE_RE = /https?:\/\/nexdrive\.[a-z]{2,10}\/genxfm[^\s"'<>\\]*/gi;
const DIRECT_GDRIVE_RE = /https?:\/\/video-downloads\.googleusercontent\.com\/[^"'\s<>]+/gi;
const REURL_RE = /dl\.php\?link=(https?:\/\/[^"'\s<>&]+)/i;
const R2_RE = /https?:\/\/[^"'\s<>]*r2\.cloudflarestorage\.com\/[^"'\s<>]+/gi;

const QUALITY_RANK = {
    '4k': 100,
    '1440p': 80,
    '1080p': 60,
    '720p': 40,
    '480p': 20,
    auto: 10,
};

let liveBase = SEEDS[0];
let lastBaseCheck = 0;

function titleScore(query, target) {
    if (!query || !target) return 0;
    const qTokens = query.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    const t = target.toLowerCase();
    if (qTokens.length === 0) return 0;
    let hits = 0;
    for (const tok of qTokens) {
        if (t.includes(tok)) hits++;
    }
    return hits / qTokens.length;
}

function extractResolution(text) {
    if (!text) return '1080p';
    if (/2160p|4k\b/i.test(text)) return '4K';
    if (/1440p|2k\b/i.test(text)) return '1440p';
    if (/1080p/i.test(text)) return '1080p';
    if (/720p/i.test(text)) return '720p';
    if (/480p/i.test(text)) return '480p';
    return '1080p';
}

function parsePostSections(html, isTv, targetSeason, baseUrl) {
    const sections = [];
    const blockRe = /<(h[2-5]|p|div)\b[^>]*>((?:(?!<(?:h[2-5]|p|div)\b)[\s\S])*?)<\/\1>/gi;
    const blocks = [];
    let m;
    while ((m = blockRe.exec(html)) !== null) {
        blocks.push({
            tag: m[1].toLowerCase(),
            text: stripTags(m[2]).replace(/\s+/g, ' ').trim(),
            start: m.index,
            end: m.index + m[0].length,
        });
    }

    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (!b.text || b.text.length > 250) continue;

        if (isTv) {
            if (!/season\s*\d+|s\d+/i.test(b.text)) continue;
            const sm = b.text.match(/season\s*(\d+)|s(\d+)/i);
            const sNum = sm ? parseInt(sm[1] || sm[2], 10) : null;
            if (sNum !== targetSeason) continue;
        } else {
            if (!/(?:480p|720p|1080p|1440p|2160p|4k)/i.test(b.text)) continue;
        }

        const qual = extractResolution(b.text);
        let sliceEnd = html.length;
        for (let j = i + 1; j < blocks.length; j++) {
            if (/^h[2-5]$/.test(blocks[j].tag)) {
                sliceEnd = blocks[j].start;
                break;
            }
        }

        const slice = html.slice(b.end, sliceEnd);
        const links = [];
        for (const a of extractAnchors(slice, baseUrl)) {
            const href = a.href;
            if (!href) continue;
            if (
                href.includes('nexdrive') ||
                href.includes('fastdl') ||
                href.includes('vcloud') ||
                href.includes('r2.cloudflarestorage.com') ||
                /\bdwd-button\b/i.test(a.className)
            ) {
                if (!links.some(l => l.href === href)) {
                    links.push({ href, text: a.text, quality: qual });
                }
            }
        }

        if (links.length > 0) {
            sections.push({ header: b.text, quality: qual, links });
        }
    }

    return sections;
}

function parseNexdriveEpisodeLinks(html, targetEpisode, baseUrl) {
    const episodeLinks = [];
    const blockRe = /<(h[2-6]|p|div)\b[^>]*>((?:(?!<(?:h[2-6]|p|div)\b)[\s\S])*?)<\/\1>/gi;
    const blocks = [];
    let m;
    while ((m = blockRe.exec(html)) !== null) {
        blocks.push({
            tag: m[1].toLowerCase(),
            text: stripTags(m[2]).replace(/\s+/g, ' ').trim(),
            start: m.index,
            end: m.index + m[0].length,
        });
    }

    const epRe = /(?:episodes?|ep|e)\s*[:.-]?\s*(\d+)/i;

    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const em = b.text.match(epRe);
        if (!em) continue;

        const epNum = parseInt(em[1], 10);
        if (epNum !== targetEpisode) continue;

        let sliceEnd = html.length;
        for (let j = i + 1; j < blocks.length; j++) {
            if (/^h[2-6]$/.test(blocks[j].tag) || epRe.test(blocks[j].text)) {
                sliceEnd = blocks[j].start;
                break;
            }
        }

        const slice = html.slice(b.end, sliceEnd);
        for (const a of extractAnchors(slice, baseUrl)) {
            if (a.href && !a.href.startsWith('#') && !episodeLinks.some(l => l.href === a.href)) {
                episodeLinks.push({ href: a.href, text: a.text, ep: epNum });
            }
        }
    }

    return episodeLinks;
}

async function getLiveBase() {
    if (liveBase && lastBaseCheck && Date.now() - lastBaseCheck < 3600000) {
        return liveBase;
    }

    const checks = await Promise.allSettled(
        SEEDS.map(async (seed) => {
            const res = await fetch(`${seed}/ts-search.php?q=avengers&page=1`, {
                headers: {
                    'User-Agent': UA,
                    Referer: `${seed}/`,
                    Accept: 'application/json',
                },
                signal: AbortSignal.timeout(3500),
            });
            if (!res.ok) return null;
            const body = await res.json();
            return body?.hits || body?.found ? seed : null;
        })
    );

    for (const chk of checks) {
        if (chk.status === 'fulfilled' && chk.value) {
            liveBase = chk.value;
            lastBaseCheck = Date.now();
            return liveBase;
        }
    }

    return SEEDS[0];
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const targetSeason = isTv ? (parseInt(s, 10) || 1) : 1;
    const targetEpisode = isTv ? (parseInt(e, 10) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        const queryTitle = meta?.title || '';
        if (!queryTitle) return null;

        const base = await getLiveBase();
        const searchUrl = `${base}/ts-search.php?q=${encodeURIComponent(queryTitle)}&page=1`;
        const searchRes = await fetch(searchUrl, {
            headers: {
                'User-Agent': UA,
                Referer: `${base}/`,
                Accept: 'application/json',
            },
            signal: AbortSignal.timeout(5000),
        });
        if (!searchRes.ok) return null;

        const searchJson = await searchRes.json();
        const hits = searchJson?.hits || [];
        if (!Array.isArray(hits) || hits.length === 0) return null;

        const targetYear = meta?.year ? parseInt(meta.year, 10) : null;
        const ranked = hits
            .map(h => {
                const doc = h?.document || {};
                const postTitle = String(doc.post_title || '').trim();
                const permalink = String(doc.permalink || '').trim();
                if (!postTitle || !permalink) return null;

                const ym = postTitle.match(/\b(19\d\d|20\d\d)\b/);
                const postYear = ym ? parseInt(ym[1], 10) : null;

                if (targetYear && postYear && Math.abs(postYear - targetYear) > 1) {
                    return null;
                }

                const score = titleScore(queryTitle, postTitle);
                const yearBonus = (targetYear && postYear && postYear === targetYear) ? 0.35 : 0;
                return {
                    title: postTitle,
                    url: permalink.startsWith('http') ? permalink : `${base}/${permalink.replace(/^\/+/, '')}`,
                    score: score + yearBonus,
                };
            })
            .filter(Boolean)
            .filter(entry => entry.score >= 0.5)
            .sort((a, b) => b.score - a.score)
            .slice(0, 1);

        if (ranked.length === 0) return null;

        const streams = [];
        const seenUrls = new Set();

        for (const candidate of ranked) {
            let postHtml = '';
            try {
                const postRes = await fetch(candidate.url, {
                    headers: { 'User-Agent': UA, Referer: `${base}/` },
                    signal: AbortSignal.timeout(5000),
                });
                if (!postRes.ok) continue;
                postHtml = await postRes.text();
            } catch {
                continue;
            }

            if (!postHtml) continue;

            const sections = parsePostSections(postHtml, isTv, targetSeason, candidate.url);
            const itemsToResolve = [];

            if (sections.length > 0) {
                for (const sec of sections) {
                    for (const l of sec.links) {
                        if (l.href.includes('nexdrive')) {
                            itemsToResolve.push({ url: l.href, quality: sec.quality, type: 'nexdrive' });
                        } else if (l.href.match(FASTDL_RE)) {
                            itemsToResolve.push({ url: l.href, quality: sec.quality, type: 'fastdl' });
                        } else if (l.href.match(R2_RE)) {
                            itemsToResolve.push({ url: l.href, quality: sec.quality, type: 'r2' });
                        }
                    }
                }
            } else {
                for (const n of postHtml.match(NEXDRIVE_RE) || []) {
                    itemsToResolve.push({ url: n, quality: '1080p', type: 'nexdrive' });
                }
                for (const f of postHtml.match(FASTDL_RE) || []) {
                    itemsToResolve.push({ url: f, quality: '1080p', type: 'fastdl' });
                }
                for (const r of postHtml.match(R2_RE) || []) {
                    itemsToResolve.push({ url: r, quality: '1080p', type: 'r2' });
                }
            }

            const selectedGateways = itemsToResolve.slice(0, 6);
            const fastdlTargets = [];
            const r2Targets = [];

            await Promise.allSettled(
                selectedGateways.map(async (item) => {
                    if (item.type === 'r2') {
                        r2Targets.push({ url: item.url, quality: item.quality });
                        return;
                    }
                    if (item.type === 'fastdl') {
                        fastdlTargets.push({ url: item.url, quality: item.quality });
                        return;
                    }
                    if (item.type === 'nexdrive') {
                        try {
                            const nRes = await fetch(item.url, {
                                headers: { 'User-Agent': UA, Referer: candidate.url },
                                signal: AbortSignal.timeout(4500),
                            });
                            if (!nRes.ok) return;
                            const nHtml = await nRes.text();

                            if (isTv) {
                                const epLinks = parseNexdriveEpisodeLinks(nHtml, targetEpisode, item.url);
                                for (const el of epLinks) {
                                    if (el.href.match(FASTDL_RE)) {
                                        fastdlTargets.push({ url: el.href, quality: item.quality });
                                    } else if (el.href.match(R2_RE)) {
                                        r2Targets.push({ url: el.href, quality: item.quality });
                                    }
                                }
                            } else {
                                for (const f of nHtml.match(FASTDL_RE) || []) {
                                    fastdlTargets.push({ url: f, quality: item.quality });
                                }
                                for (const r of nHtml.match(R2_RE) || []) {
                                    r2Targets.push({ url: r, quality: item.quality });
                                }
                            }
                        } catch { }
                    }
                })
            );

            for (const item of r2Targets) {
                if (seenUrls.has(item.url)) continue;
                seenUrls.add(item.url);
                streams.push({
                    url: item.url,
                    server: `Vegamovies - Cloudflare R2 (${item.quality})`,
                    quality: item.quality,
                    type: 'mp4',
                    headers: { 'User-Agent': UA },
                });
            }

            const fastdlResults = await Promise.allSettled(
                fastdlTargets.slice(0, 4).map(async (item) => {
                    try {
                        const fRes = await fetch(item.url, {
                            headers: { 'User-Agent': UA, Referer: candidate.url },
                            signal: AbortSignal.timeout(4500),
                        });
                        if (!fRes.ok) return { quality: item.quality, urls: [] };
                        const fHtml = await fRes.text();
                        const gMatches = fHtml.match(DIRECT_GDRIVE_RE) || [];
                        const reMatch = fHtml.match(REURL_RE);
                        if (reMatch && reMatch[1].startsWith('http') && !gMatches.includes(reMatch[1])) {
                            gMatches.push(reMatch[1]);
                        }
                        return { quality: item.quality, urls: gMatches };
                    } catch {
                        return { quality: item.quality, urls: [] };
                    }
                })
            );

            for (const fRes of fastdlResults) {
                if (fRes.status !== 'fulfilled' || !fRes.value?.urls) continue;
                const secQual = fRes.value.quality;
                for (const directUrl of fRes.value.urls) {
                    if (seenUrls.has(directUrl)) continue;
                    seenUrls.add(directUrl);

                    let qual = secQual || '1080p';
                    if (/\b(?:2160p|4k)\b/i.test(directUrl)) qual = '4K';
                    else if (/\b(?:1440p|2k)\b/i.test(directUrl)) qual = '1440p';
                    else if (/\b1080p\b/i.test(directUrl)) qual = '1080p';
                    else if (/\b720p\b/i.test(directUrl)) qual = '720p';
                    else if (/\b480p\b/i.test(directUrl)) qual = '480p';

                    streams.push({
                        url: directUrl,
                        server: `Vegamovies - Google Drive (${qual})`,
                        quality: qual,
                        type: 'mp4',
                        headers: { 'User-Agent': UA },
                    });
                }
            }

            if (streams.length > 0) break;
        }

        streams.sort((a, b) => {
            const qA = (a.quality || '1080p').toLowerCase();
            const qB = (b.quality || '1080p').toLowerCase();
            return (QUALITY_RANK[qB] || 0) - (QUALITY_RANK[qA] || 0);
        });

        return formatStreamResult(streams);
    } catch {
        return null;
    }
}