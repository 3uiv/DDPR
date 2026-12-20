import {
    extractAnchors,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    stripTags,
} from '../utils/helpers.js';

const BASE_URL = 'https://4khdhub.click';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';
const DOMAINS_URL = 'https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json';
const domainCache = { url: BASE_URL, ts: 0 };

async function fetchLatestDomain() {
    const now = Date.now();
    if (now - domainCache.ts < 3600000) return domainCache.url;
    try {
        const res = await fetch(DOMAINS_URL, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
            const data = await res.json();
            if (data && data['4khdhub']) {
                domainCache.url = data['4khdhub'];
                domainCache.ts = now;
            }
        }
    } catch { }
    return domainCache.url;
}

async function fetchText(url, options = {}) {
    const retries = options.retries !== undefined ? options.retries : 2;
    const delay = options.delay !== undefined ? options.delay : 1000;
    for (let i = 0; i <= retries; i++) {
        try {
            const response = await fetch(url, {
                headers: {
                    'User-Agent': USER_AGENT,
                    ...(options.headers || {}),
                },
                signal: AbortSignal.timeout(10000),
            });
            if (response.ok) return await response.text();
        } catch { }
        if (i < retries) {
            await new Promise(r => setTimeout(r, delay * Math.pow(2, i)));
        }
    }
    return null;
}

function rot13Cipher(str) {
    return str.replace(/[a-zA-Z]/g, (c) => {
        return String.fromCharCode((c <= 'Z' ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26);
    });
}

function levenshteinDistance(s, t) {
    if (s === t) return 0;
    const n = s.length;
    const m = t.length;
    if (n === 0) return m;
    if (m === 0) return n;
    const d = [];
    for (let i = 0; i <= n; i++) {
        d[i] = [];
        d[i][0] = i;
    }
    for (let j = 0; j <= m; j++) {
        d[0][j] = j;
    }
    for (let i = 1; i <= n; i++) {
        for (let j = 1; j <= m; j++) {
            const cost = s.charAt(i - 1) === t.charAt(j - 1) ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        }
    }
    return d[n][m];
}

function parseBytes(val) {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    const match = val.match(/^([0-9.]+)\s*([a-zA-Z]+)$/);
    if (!match) return 0;
    const num = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    let multiplier = 1;
    if (unit.startsWith('k')) multiplier = 1024;
    else if (unit.startsWith('m')) multiplier = 1024 * 1024;
    else if (unit.startsWith('g')) multiplier = 1024 * 1024 * 1024;
    else if (unit.startsWith('t')) multiplier = 1024 * 1024 * 1024 * 1024;
    return num * multiplier;
}

function extractElementsByClass(html, className) {
    if (!html) return [];
    const results = [];
    const openRe = new RegExp(`<([a-zA-Z0-9]+)\\b[^>]*\\bclass\\s*=\\s*(?:"[^"]*\\b${className}\\b[^"]*"|'[^']*\\b${className}\\b[^']*')[^>]*>`, 'gi');
    let m;
    while ((m = openRe.exec(html)) !== null) {
        const tag = m[1];
        const tagRe = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, 'gi');
        tagRe.lastIndex = m.index;
        let depth = 0;
        let tm;
        let endIdx = -1;
        while ((tm = tagRe.exec(html)) !== null) {
            if (tm[1] === '/') {
                depth--;
                if (depth === 0) {
                    endIdx = tm.index + tm[0].length;
                    break;
                }
            } else {
                depth++;
            }
        }
        if (endIdx !== -1) {
            results.push(html.slice(m.index, endIdx));
            openRe.lastIndex = endIdx;
        }
    }
    return results;
}

async function fetchPageUrl(name, year, isSeries) {
    const domain = await fetchLatestDomain();
    const searchUrl = `${domain}/?s=${encodeURIComponent(`${name} ${year || ''}`.trim())}`;
    const html = await fetchText(searchUrl);
    if (!html) return null;

    const targetType = isSeries ? 'Series' : 'Movies';
    const cards = extractElementsByClass(html, 'movie-card');

    for (const cardHtml of cards) {
        const formats = extractElementsByClass(cardHtml, 'movie-card-format');
        const hasFormat = formats.some(f => stripTags(f).includes(targetType));
        if (!hasFormat) continue;

        const metaEls = extractElementsByClass(cardHtml, 'movie-card-meta');
        const metaText = metaEls.map(m => stripTags(m)).join(' ');
        const movieCardYear = parseInt(metaText, 10);
        if (year && (isNaN(movieCardYear) || Math.abs(movieCardYear - year) > 1)) continue;

        const titleEls = extractElementsByClass(cardHtml, 'movie-card-title');
        const movieCardTitle = stripTags(titleEls[0] || '').replace(/\[.*?\]/g, '').trim();
        const distance = levenshteinDistance(movieCardTitle.toLowerCase(), name.toLowerCase());
        if (distance >= 5) continue;

        const hrefMatch = cardHtml.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        let href = hrefMatch ? (hrefMatch[1] || hrefMatch[2] || '') : '';
        if (!href) continue;
        if (!href.startsWith('http')) {
            href = domain + (href.startsWith('/') ? '' : '/') + href;
        }
        return href;
    }

    return null;
}

async function resolveRedirectUrl(redirectUrl) {
    if (redirectUrl.includes('hubcloud.') || redirectUrl.includes('hubdrive.')) {
        return redirectUrl;
    }
    const redirectHtml = await fetchText(redirectUrl);
    if (!redirectHtml) return redirectUrl;
    try {
        const redirectDataMatch = redirectHtml.match(/'o','(.*?)'/);
        if (!redirectDataMatch) return redirectUrl;
        const step1 = atob(redirectDataMatch[1]);
        const step2 = atob(step1);
        const step3 = rot13Cipher(step2);
        const step4 = atob(step3);
        const redirectData = JSON.parse(step4);
        if (redirectData && redirectData.o) {
            return atob(redirectData.o);
        }
    } catch { }
    return redirectUrl;
}

async function extractSourceResults(itemHtml) {
    const sizeMatch = itemHtml.match(/([\d.]+ ?[GM]B)/);
    const heightMatch = itemHtml.match(/\d{3,}p/);
    const titleEls = [
        ...extractElementsByClass(itemHtml, 'file-title'),
        ...extractElementsByClass(itemHtml, 'episode-file-title'),
    ];
    const title = stripTags(titleEls[0] || '').trim();
    let height = heightMatch ? parseInt(heightMatch[0], 10) : 0;
    if (height === 0 && (title.includes('4K') || title.includes('4k') || itemHtml.includes('4K') || itemHtml.includes('4k'))) {
        height = 2160;
    }
    const meta = {
        bytes: sizeMatch ? parseBytes(sizeMatch[1]) : 0,
        height,
        title,
    };

    const anchors = extractAnchors(itemHtml);
    const hubCloudLink = anchors.find(a =>
        a.text.includes('HubCloud') || a.href.includes('hubcloud.') || a.href.includes('hubcloud/')
    )?.href;

    if (hubCloudLink) {
        const resolved = await resolveRedirectUrl(hubCloudLink);
        return { url: resolved, meta };
    }

    const hubDriveLink = anchors.find(a =>
        a.text.includes('HubDrive') || a.href.includes('hubdrive.') || a.href.includes('hubdrive/')
    )?.href;

    if (hubDriveLink) {
        const resolvedDrive = await resolveRedirectUrl(hubDriveLink);
        if (resolvedDrive) {
            const hubDriveHtml = await fetchText(resolvedDrive);
            if (hubDriveHtml) {
                const innerAnchors = extractAnchors(hubDriveHtml);
                const innerCloudLink = innerAnchors.find(a =>
                    a.text.includes('HubCloud') || a.href.includes('hubcloud.') || a.href.includes('hubcloud/')
                )?.href;
                if (innerCloudLink) {
                    return { url: innerCloudLink, meta };
                }
            }
        }
    }

    return null;
}

async function extractHubCloud(hubCloudUrl, baseMeta) {
    if (!hubCloudUrl) return [];
    const redirectHtml = await fetchText(hubCloudUrl, { headers: { Referer: hubCloudUrl } });
    if (!redirectHtml) return [];
    const redirectUrlMatch = redirectHtml.match(/var url ?= ?'(.*?)'/);
    if (!redirectUrlMatch) return [];
    const finalLinksUrl = redirectUrlMatch[1];
    const linksHtml = await fetchText(finalLinksUrl, { headers: { Referer: hubCloudUrl } });
    if (!linksHtml) return [];

    const sizeMatch = linksHtml.match(/\bid\s*=\s*(?:"size"|'size')[^>]*>([\s\S]*?)<\/[^>]+>/i);
    const sizeText = sizeMatch ? stripTags(sizeMatch[1]).trim() : '';
    const titleMatch = linksHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const titleText = titleMatch ? stripTags(titleMatch[1]).trim() : '';

    const currentMeta = {
        ...baseMeta,
        bytes: parseBytes(sizeText) || baseMeta.bytes,
        title: titleText || baseMeta.title,
    };

    const results = [];
    for (const { text, href } of extractAnchors(linksHtml)) {
        if (!href) continue;
        if (text.includes('10Gbps') || text.includes('PixelServer') || href.includes('hubcloud.cx')) {
            results.push({ source: 'HubCloud 10Gbps', url: href, meta: currentMeta });
        } else if (text.includes('Download File') || href.includes('r2.dev')) {
            results.push({ source: 'Direct R2', url: href, meta: currentMeta });
        } else if (text.includes('ZipDisk') || href.includes('workers.dev')) {
            results.push({ source: 'ZipDisk Server', url: href, meta: currentMeta });
        } else if (text.includes('FSL')) {
            results.push({ source: 'FSL', url: href, meta: currentMeta });
        }
    }
    return results;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isSeries = s != null && e != null;

    try {
        const tmdbDetails = await getTmdbMetadata(id, isSeries, resolveTmdbKey(args, sdk));
        if (!tmdbDetails?.title) return null;

        const { title, year } = tmdbDetails;
        const pageUrl = await fetchPageUrl(title, year || 0, isSeries);
        if (!pageUrl) return null;

        const html = await fetchText(pageUrl);
        if (!html) return null;

        const itemsToProcess = [];
        if (isSeries) {
            const seasonStr = 'S' + String(s).padStart(2, '0');
            const episodeStr = 'Episode-' + String(e).padStart(2, '0');
            const episodeItems = extractElementsByClass(html, 'episode-item');
            for (const epItem of episodeItems) {
                const epTitles = extractElementsByClass(epItem, 'episode-title');
                if (epTitles.some(t => stripTags(t).includes(seasonStr))) {
                    const dlItems = extractElementsByClass(epItem, 'episode-download-item');
                    for (const dlItem of dlItems) {
                        if (stripTags(dlItem).includes(episodeStr)) {
                            itemsToProcess.push(dlItem);
                        }
                    }
                }
            }
        } else {
            itemsToProcess.push(...extractElementsByClass(html, 'download-item'));
        }

        if (!itemsToProcess.length) return null;

        const streamLists = await Promise.all(
            itemsToProcess.map(async (itemHtml) => {
                try {
                    const sourceResult = await extractSourceResults(itemHtml);
                    if (sourceResult && sourceResult.url) {
                        const extractedLinks = await extractHubCloud(sourceResult.url, sourceResult.meta);
                        return extractedLinks.map((link) => ({
                            url: link.url,
                            server: `4KHDHub - ${link.source}${sourceResult.meta.height ? ` ${sourceResult.meta.height}p` : ''}`,
                            quality: sourceResult.meta.height ? `${sourceResult.meta.height}p` : 'Auto',
                        }));
                    }
                    return [];
                } catch {
                    return [];
                }
            })
        );

        const streams = streamLists.flat();
        return formatStreamResult(streams);
    } catch {
        return null;
    }
}