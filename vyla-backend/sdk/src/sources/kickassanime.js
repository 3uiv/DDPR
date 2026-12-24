import {
    cleanTitle,
    decodeHtml,
    extractAnchors,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    stripTags,
    USER_AGENT,
} from '../utils/helpers.js';

const BASE_URL = 'https://kickassanime.com.es';

const SITE_HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function normalizeSearchTitles(titles) {
    const out = [];
    for (const t of titles) {
        if (!t || typeof t !== 'string') continue;
        const trimmed = t.trim();
        if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    }
    return out;
}

async function searchSeries(query) {
    try {
        const res = await fetch(`${BASE_URL}/wp-admin/admin-ajax.php`, {
            method: 'POST',
            headers: {
                ...SITE_HEADERS,
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'X-Requested-With': 'XMLHttpRequest',
            },
            body: `action=ts_ac_do_search&ts_ac_query=${encodeURIComponent(query)}`,
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return [];
        const data = await res.json().catch(() => null);
        const list = data?.series?.[0]?.all;
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function scoreSeriesItem(item, primaryTitle, originalTitle, altTitles, isTv, seasonNum, epNum) {
    if (!item?.post_title || !item?.post_link) return -1;

    const itemNorm = cleanTitle(item.post_title);
    if (!itemNorm) return -1;

    const pNorm = cleanTitle(primaryTitle);
    const oNorm = cleanTitle(originalTitle);

    let bestTitleScore = -1;
    if (pNorm && itemNorm === pNorm) {
        bestTitleScore = 130;
    } else if (oNorm && itemNorm === oNorm) {
        bestTitleScore = 120;
    } else {
        for (const t of altTitles) {
            const targetNorm = cleanTitle(t);
            if (!targetNorm) continue;
            if (itemNorm === targetNorm) bestTitleScore = Math.max(bestTitleScore, 80);
            else if (itemNorm.startsWith(targetNorm) || targetNorm.startsWith(itemNorm)) bestTitleScore = Math.max(bestTitleScore, 50);
            else if (itemNorm.includes(targetNorm) || targetNorm.includes(itemNorm)) bestTitleScore = Math.max(bestTitleScore, 25);
        }
    }
    if (bestTitleScore < 0) return -1;

    let score = bestTitleScore;
    const rawTitle = String(item.post_title);
    const latestEp = parseInt(item.post_latest, 10) || 0;

    if (isTv) {
        if (latestEp > 0) {
            score += latestEp >= epNum ? 30 : -50;
        }
        if (seasonNum > 1) {
            const sRe = new RegExp(`(?:season\\s*${seasonNum}|${seasonNum}(?:nd|rd|th)\\s*season|part\\s*${seasonNum})\\b`, 'i');
            if (sRe.test(rawTitle)) score += 50;
        } else if (seasonNum === 1) {
            if (/(?:season\s*[2-9]|\d+(?:nd|rd|th)\s*season|part\s*[2-9])/i.test(rawTitle)) {
                score -= 40;
            }
        }
        if (/(?:movie|ova|special|fan\s*letter|heroines|koisuru|gyojin)/i.test(rawTitle) && !/(?:movie|ova|special|fan\s*letter|heroines|koisuru|gyojin)/i.test(primaryTitle || '')) {
            score -= 60;
        }
    } else {
        if (latestEp === 1) score += 20;
    }

    return score;
}

function findEpisodeUrl(html, seriesUrl, epNum, isTv) {
    let scope = html;
    const epStart = html.search(/class=["'][^"']*\beplister\b/i);
    if (epStart !== -1) {
        const ulEnd = html.indexOf('</ul>', epStart);
        if (ulEnd !== -1) {
            scope = html.slice(epStart, ulEnd + 5);
        }
    }

    const anchors = extractAnchors(scope, seriesUrl);

    const episodeAnchors = anchors.filter(a => {
        if (!a.href || !a.href.startsWith('http')) return false;
        if (a.href === seriesUrl || a.href.includes('/series/') || a.href.includes('/genres/') || a.href.includes('#')) return false;
        return /episode/i.test(a.href) || /\bepl-num\b/i.test(a.raw || '') || /^\s*\d+\b/.test(a.text);
    });

    if (!isTv && episodeAnchors.length > 0) {
        return episodeAnchors[0].href;
    }

    const hrefRe = new RegExp(`-episode-0*${epNum}(?:-|/|$)`, 'i');
    for (const a of episodeAnchors) {
        if (hrefRe.test(a.href)) return a.href;
    }

    const textRe = new RegExp(`(?:^|\\bepisode\\s*|\\bep\\.?\\s*)0*${epNum}\\b`, 'i');
    for (const a of episodeAnchors) {
        if (textRe.test(a.text)) return a.href;
    }

    const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let m;
    while ((m = liRe.exec(scope)) !== null) {
        const block = m[1];
        const numMatch = block.match(/<div[^>]*class=["'][^"']*\bepl-num\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
        const numVal = numMatch ? parseInt(stripTags(numMatch[1]).trim(), 10) : NaN;
        if (numVal === epNum) {
            const hrefMatch = block.match(/href=["']([^"']+)["']/i);
            if (hrefMatch?.[1]) return new URL(decodeHtml(hrefMatch[1]), seriesUrl).href;
        }
    }

    return null;
}

function extractEmbedUrls(epHtml, epUrl) {
    const embeds = [];
    const seen = new Set();

    const add = (rawSrc, label) => {
        if (!rawSrc || typeof rawSrc !== 'string') return;
        const clean = decodeHtml(rawSrc).trim();
        if (!clean || clean === 'about:blank') return;
        try {
            const full = new URL(clean, epUrl).href;
            if (!full.startsWith('http') || seen.has(full)) return;
            seen.add(full);
            embeds.push({ url: full, label: label || 'Server' });
        } catch { }
    };

    const pembedMatch = epHtml.match(/<div[^>]*id=["']pembed["'][^>]*>([\s\S]*?)<\/div>/i);
    const pembedScope = pembedMatch ? pembedMatch[1] : epHtml;
    const iframeRe = /<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi;
    let im;
    while ((im = iframeRe.exec(pembedScope)) !== null) {
        add(im[1], 'Default');
    }

    const optionRe = /<option\b[^>]*\bvalue=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi;
    let om;
    while ((om = optionRe.exec(epHtml)) !== null) {
        const val = om[1].trim();
        const label = stripTags(om[2]).trim();
        if (!val || /select\s+video\s+server/i.test(label)) continue;
        try {
            const decoded = Buffer.from(val, 'base64').toString('utf8');
            const optIframe = decoded.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i);
            if (optIframe?.[1]) {
                add(optIframe[1], label);
            } else if (/^https?:\/\//i.test(decoded.trim())) {
                add(decoded.trim(), label);
            }
        } catch { }
    }

    return embeds;
}

function unescapeJsString(str) {
    return String(str || '')
        .replace(/\\u003d/gi, '=')
        .replace(/\\u0026/gi, '&')
        .replace(/\\u003c/gi, '<')
        .replace(/\\u003e/gi, '>')
        .replace(/\\u002f/gi, '/')
        .replace(/\\"/g, '"')
        .replace(/\\\//g, '/');
}

function parseBloggerStreams(html, serverLabel) {
    const streams = [];
    const seen = new Set();

    const dataPMatch = html.match(/\bdata-p=["']([^"']+)["']/i);
    const rawBlock = dataPMatch ? decodeHtml(dataPMatch[1]) : decodeHtml(html);

    const streamingIdx = rawBlock.indexOf('streamingData');
    if (streamingIdx !== -1) {
        let strStart = rawBlock.lastIndexOf('"{', streamingIdx);
        if (strStart === -1) strStart = rawBlock.lastIndexOf('"{\\"', streamingIdx);

        if (strStart !== -1) {
            let escaped = false;
            let endIdx = -1;
            for (let i = strStart + 1; i < rawBlock.length; i++) {
                const ch = rawBlock[i];
                if (escaped) {
                    escaped = false;
                    continue;
                }
                if (ch === '\\') {
                    escaped = true;
                    continue;
                }
                if (ch === '"') {
                    endIdx = i;
                    break;
                }
            }

            if (endIdx > strStart) {
                try {
                    const innerJsonStr = JSON.parse(rawBlock.slice(strStart, endIdx + 1));
                    const parsed = JSON.parse(innerJsonStr);
                    const formats = Array.isArray(parsed?.streamingData?.formats) ? parsed.streamingData.formats : [];
                    for (const fmt of formats) {
                        const url = fmt?.url;
                        if (!url || typeof url !== 'string' || !url.startsWith('http') || seen.has(url)) continue;
                        seen.add(url);

                        const quality = fmt.qualityLabel || (fmt.height ? `${fmt.height}p` : fmt.itag === 22 ? '720p' : fmt.itag === 18 ? '360p' : 'Auto');
                        const height = Number(fmt.height) || (fmt.itag === 22 ? 720 : fmt.itag === 18 ? 360 : 0);

                        streams.push({
                            url,
                            server: `KickAssAnime - ${serverLabel} (${quality})`,
                            quality,
                            type: 'mp4',
                            headers: {
                                'User-Agent': USER_AGENT,
                                Referer: 'https://www.blogger.com/',
                                Origin: 'https://www.blogger.com',
                            },
                            _rank: height,
                        });
                    }
                } catch { }
            }
        }
    }

    if (!streams.length) {
        const cleanBlock = unescapeJsString(rawBlock);
        const urlRe = /https:\/\/[a-z0-9.-]+\.googlevideo\.com\/videoplayback\?[^"'\s<>\\]+/gi;
        let m;
        while ((m = urlRe.exec(cleanBlock)) !== null) {
            const url = m[0];
            if (/[?&]sabr=1\b/i.test(url) || seen.has(url)) continue;
            seen.add(url);

            const itagMatch = url.match(/[?&]itag=(\d+)/);
            const itag = itagMatch ? Number(itagMatch[1]) : 0;
            const quality = itag === 37 ? '1080p' : itag === 22 ? '720p' : itag === 18 ? '360p' : 'Auto';
            const rank = itag === 37 ? 1080 : itag === 22 ? 720 : itag === 18 ? 360 : 0;

            streams.push({
                url,
                server: `KickAssAnime - ${serverLabel} (${quality})`,
                quality,
                type: 'mp4',
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: 'https://www.blogger.com/',
                    Origin: 'https://www.blogger.com',
                },
                _rank: rank,
            });
        }
    }

    return streams;
}

async function resolveEmbed(embed) {
    try {
        const embedUrl = embed.url;
        const embedOrigin = new URL(embedUrl).origin;
        const res = await fetch(embedUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return [];
        const html = await res.text();

        if (/blogger\.com/i.test(embedOrigin)) {
            return parseBloggerStreams(html, embed.label);
        }

        const directMatch =
            html.match(/sources\s*:\s*\[\s*\{\s*file\s*:\s*['"](https?:\/\/[^'"]+)['"]/i) ||
            html.match(/file\s*:\s*['"](https?:\/\/[^'"]+\.(?:m3u8|mp4)[^'"]*)['"]/i);

        if (directMatch?.[1]) {
            const url = directMatch[1].replace(/\\\//g, '/');
            return [{
                url,
                server: `KickAssAnime - ${embed.label}`,
                quality: 'Auto',
                type: url.includes('.m3u8') ? 'hls' : 'mp4',
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: `${embedOrigin}/`,
                    Origin: embedOrigin,
                },
                _rank: 0,
            }];
        }

        return [];
    } catch {
        return [];
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const seasonNum = isTv ? (parseInt(s, 10) || 1) : 1;
    const epNum = isTv ? (parseInt(e, 10) || 1) : 1;
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        if (!meta?.isAnime) return null;

        const titles = normalizeSearchTitles([
            meta.title,
            meta.originalTitle,
            ...(meta.titles || []),
        ]);
        if (!titles.length) return null;

        const queries = [];
        if (isTv && seasonNum > 1) {
            queries.push(`${titles[0]} Season ${seasonNum}`);
        }
        for (const t of titles.slice(0, 3)) {
            if (!queries.includes(t)) queries.push(t);
        }

        let bestMatch = null;
        let bestScore = -1;

        for (const q of queries) {
            const results = await searchSeries(q);
            for (const item of results) {
                const sc = scoreSeriesItem(item, meta.title, meta.originalTitle, titles, isTv, seasonNum, epNum);
                if (sc > bestScore) {
                    bestScore = sc;
                    bestMatch = item;
                }
            }
            if (bestScore >= 150) break;
        }

        if (!bestMatch?.post_link) return null;

        const seriesRes = await fetch(bestMatch.post_link, {
            headers: SITE_HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!seriesRes.ok) return null;
        const seriesHtml = await seriesRes.text();

        const epUrl = findEpisodeUrl(seriesHtml, bestMatch.post_link, epNum, isTv);
        if (!epUrl) return null;

        const epRes = await fetch(epUrl, {
            headers: {
                ...SITE_HEADERS,
                Referer: bestMatch.post_link,
            },
            signal: AbortSignal.timeout(10000),
        });
        if (!epRes.ok) return null;
        const epHtml = await epRes.text();

        const embeds = extractEmbedUrls(epHtml, epUrl);
        if (!embeds.length) return null;

        const settled = await Promise.allSettled(embeds.map(emb => resolveEmbed(emb)));
        const allUrls = [];
        const seen = new Set();

        for (const r of settled) {
            if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
            for (const item of r.value) {
                if (!item?.url || seen.has(item.url)) continue;
                seen.add(item.url);
                allUrls.push(item);
            }
        }

        if (!allUrls.length) return null;

        allUrls.sort((a, b) => (b._rank || 0) - (a._rank || 0));
        const cleaned = allUrls.map(({ _rank, ...rest }) => rest);

        return formatStreamResult(cleaned);
    } catch {
        return null;
    }
}