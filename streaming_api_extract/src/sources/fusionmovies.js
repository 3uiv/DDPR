import {
    cleanTitle,
    decodeHtml,
    extractAnchors,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
} from '../utils/helpers.js';

const BASE_URL = 'https://www4.fusionmovies.to';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

function collectCookies(res, jar) {
    const raw = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie')].filter(Boolean);
    for (const entry of raw) {
        const pair = String(entry).split(';')[0].trim();
        const eqIdx = pair.indexOf('=');
        if (eqIdx > 0) {
            jar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
        }
    }
}

function formatCookieHeader(jar) {
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function fetchWithJar(url, jar, extraHeaders = {}, timeout = 8000) {
    let currentUrl = url;
    for (let hop = 0; hop < 5; hop++) {
        const cookie = formatCookieHeader(jar);
        const res = await fetch(currentUrl, {
            redirect: 'manual',
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                ...(cookie ? { Cookie: cookie } : {}),
                ...extraHeaders,
            },
            signal: AbortSignal.timeout(timeout),
        });
        collectCookies(res, jar);
        if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location');
            if (!loc) return res;
            currentUrl = new URL(loc, currentUrl).href;
            continue;
        }
        return Object.defineProperty(res, 'resolvedUrl', { value: currentUrl });
    }
    throw new Error('Too many redirects');
}

function getAttr(attrs, name) {
    const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    const m = attrs.match(re);
    return m ? decodeHtml(m[1] ?? m[2] ?? '').trim() : '';
}

function parseSearchCards(rawBody) {
    let html = rawBody;
    if (rawBody.trimStart().startsWith('{')) {
        try {
            const parsed = JSON.parse(rawBody);
            if (typeof parsed?.html === 'string') html = parsed.html;
        } catch { }
    }

    const cards = [];
    const seen = new Set();
    const re = /<div\b([^>]*\bdata-href\s*=\s*(?:"[^"]*"|'[^']*')[^>]*)>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        const attrs = m[1];
        const href = getAttr(attrs, 'data-href');
        const id = getAttr(attrs, 'data-id');
        const name = getAttr(attrs, 'data-name');
        const yearStr = getAttr(attrs, 'data-year');
        const cls = getAttr(attrs, 'class');
        if (!href || !name || seen.has(href)) continue;
        seen.add(href);

        const isSeries = /\bseries\b/i.test(cls) || href.startsWith('/tv-series/');
        cards.push({
            id,
            href: href.startsWith('http') ? href : `${BASE_URL}${href.startsWith('/') ? '' : '/'}${href}`,
            name,
            year: /^\d{4}$/.test(yearStr) ? parseInt(yearStr, 10) : null,
            isSeries,
        });
    }

    if (!cards.length) {
        const itemRe = /<a\b([^>]*\bclass\s*=\s*"[^"]*\bresult-item\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi;
        while ((m = itemRe.exec(html)) !== null) {
            const attrs = m[1];
            const inner = m[2];
            const href = getAttr(attrs, 'href');
            if (!href || (!href.startsWith('/film/') && !href.startsWith('/tv-series/')) || seen.has(href)) continue;
            seen.add(href);

            const nameMatch = inner.match(/<div\b[^>]*\bclass\s*=\s*"[^"]*\bname\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            const durMatch = inner.match(/<div\b[^>]*\bclass\s*=\s*"[^"]*\bdur\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            const name = nameMatch ? decodeHtml(nameMatch[1]).trim() : '';
            if (!name) continue;
            const yearMatch = durMatch ? durMatch[1].match(/\((\d{4})\)/) : null;
            const idParts = href.split('/').filter(Boolean);

            cards.push({
                id: idParts[idParts.length - 1] || '',
                href: `${BASE_URL}${href}`,
                name,
                year: yearMatch ? parseInt(yearMatch[1], 10) : null,
                isSeries: href.startsWith('/tv-series/'),
            });
        }
    }

    return cards;
}

function scoreCard(card, titles, targetYear, isTv, seasonNum) {
    if (card.isSeries !== isTv) return -1;

    const cardClean = card.name
        .replace(/\(\d{4}\)/g, '')
        .replace(/\s*-\s*Season\s*\d+/i, '')
        .replace(/\[[^\]]*\]/g, '')
        .trim();
    const cardNorm = cleanTitle(cardClean);
    if (!cardNorm) return -1;

    let bestTitleScore = -1;
    for (const t of titles) {
        const tn = cleanTitle(t);
        if (!tn) continue;
        if (cardNorm === tn) bestTitleScore = Math.max(bestTitleScore, 100);
        else if (cardNorm.startsWith(tn) || tn.startsWith(cardNorm)) bestTitleScore = Math.max(bestTitleScore, 60);
        else if (cardNorm.includes(tn)) bestTitleScore = Math.max(bestTitleScore, 30);
    }
    if (bestTitleScore < 0) return -1;

    let score = bestTitleScore;
    if (isTv) {
        const sm = card.name.match(/Season\s*(\d+)/i);
        if (sm) {
            if (Number(sm[1]) === seasonNum) score += 80;
            else return -1;
        }
    } else if (targetYear && card.year) {
        const diff = Math.abs(card.year - targetYear);
        if (diff === 0) score += 40;
        else if (diff === 1) score += 15;
        else score -= 40;
    }

    if (/\b(?:mockbuster|making of|real story)\b/i.test(card.name)) score -= 50;
    return score;
}

function findWatchPath(html, detailUrl, cardId, isTv, episodeNum) {
    if (/-watch\.html/i.test(detailUrl)) return detailUrl;

    const escapedId = cardId ? cardId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    if (!isTv && escapedId) {
        try {
            const path = new URL(detailUrl).pathname;
            if (new RegExp(`/${escapedId}/[A-Za-z0-9_-]{6,16}$`).test(path)) {
                return detailUrl;
            }
        } catch { }
    }

    const anchors = extractAnchors(html, detailUrl);
    if (isTv) {
        const epPatterns = [
            new RegExp(`\\bEpisode\\s*0*${episodeNum}\\b`, 'i'),
            new RegExp(`\\bEp\\.?\\s*0*${episodeNum}\\b`, 'i'),
            new RegExp(`\\bS\\d+E0*${episodeNum}\\b`, 'i'),
            new RegExp(`^0*${episodeNum}$`),
        ];
        for (const a of anchors) {
            if (cardId && !a.href.includes(cardId) && !/-watch\.html/i.test(a.href)) continue;
            const hay = `${a.text} ${a.title} ${a.attrs}`;
            if (epPatterns.some(re => re.test(hay))) {
                return a.href;
            }
        }
    }

    const watchAnchor = anchors.find(a => /-watch\.html/i.test(a.href));
    if (watchAnchor) return watchAnchor.href;

    if (escapedId) {
        const subAnchor = anchors.find(a => {
            try {
                return new RegExp(`/${escapedId}/[A-Za-z0-9_-]{6,16}(?:-watch\\.html)?$`).test(new URL(a.href).pathname);
            } catch {
                return false;
            }
        });
        if (subAnchor) return subAnchor.href;

        const inlineMatch = html.match(new RegExp(`["'](/(?:film|tv-series)/[^"']*/${escapedId}/[A-Za-z0-9_-]{6,16}(?:-watch\\.html)?)["']`));
        if (inlineMatch?.[1]) return `${BASE_URL}${inlineMatch[1]}`;
    }

    return detailUrl;
}

function toWatchAjaxUrl(watchUrl) {
    const clean = watchUrl.split('#')[0].split('?')[0];
    return clean.endsWith('-watch.html') ? clean : `${clean.replace(/\/+$/, '')}-watch.html`;
}

function extractServers(html) {
    const matches = html.match(/\bserver_\d+\b/gi) || [];
    const unique = [...new Set(matches.map(s => s.toLowerCase()))];
    if (unique.length) return unique;
    return ['server_2', 'server_1', 'server_3'];
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const seasonNum = isTv ? (parseInt(s, 10) || 1) : 1;
    const episodeNum = isTv ? (parseInt(e, 10) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        const titles = meta?.titles?.length ? meta.titles : (meta?.title ? [meta.title] : []);
        if (!titles.length) return null;

        const jar = new Map();

        const homeRes = await fetchWithJar(`${BASE_URL}/`, jar, {}, 6000);
        if (homeRes.ok) await homeRes.text();

        const searchQuery = isTv && seasonNum > 1 ? `${titles[0]} Season ${seasonNum}` : titles[0];
        const searchUrl = `${BASE_URL}/get_search/${encodeURIComponent(searchQuery)}`;
        const searchRes = await fetchWithJar(searchUrl, jar, {
            Referer: `${BASE_URL}/`,
        }, 8000);
        if (!searchRes.ok) return null;

        const searchHtml = await searchRes.text();
        const cards = parseSearchCards(searchHtml);
        if (!cards.length) return null;

        let bestCard = null;
        let bestScore = -1;
        for (const card of cards) {
            const sc = scoreCard(card, titles, meta.year, isTv, seasonNum);
            if (sc > bestScore) {
                bestScore = sc;
                bestCard = card;
            }
        }
        if (!bestCard) return null;

        const detailRes = await fetchWithJar(bestCard.href, jar, { Referer: searchUrl }, 8000);
        if (!detailRes.ok) return null;
        const detailUrl = detailRes.resolvedUrl || detailRes.url || bestCard.href;
        const detailHtml = await detailRes.text();

        const rawWatchUrl = findWatchPath(detailHtml, detailUrl, bestCard.id, isTv, episodeNum);
        const watchAjaxUrl = toWatchAjaxUrl(rawWatchUrl);

        let watchHtml = detailHtml;
        if (watchAjaxUrl !== detailUrl) {
            try {
                const wRes = await fetchWithJar(watchAjaxUrl, jar, { Referer: detailUrl }, 8000);
                if (wRes.ok) watchHtml = await wRes.text();
            } catch { }
        }

        const servers = extractServers(watchHtml);
        const serverResults = await Promise.allSettled(
            servers.map(async (serverName) => {
                const ajaxUrl = `${watchAjaxUrl}?server=${encodeURIComponent(serverName)}&_=${Date.now()}`;
                const res = await fetchWithJar(ajaxUrl, jar, {
                    Accept: 'application/json, text/javascript, */*; q=0.01',
                    Referer: watchAjaxUrl,
                    'X-Requested-With': 'XMLHttpRequest',
                }, 8000);
                if (!res.ok) return [];
                const json = await res.json().catch(() => null);
                if (!Array.isArray(json)) return [];

                return json.map(item => {
                    const streamUrl = item?.src || item?.file;
                    if (typeof streamUrl !== 'string' || !streamUrl.startsWith('http')) return null;
                    const qNum = parseInt(item.label, 10);
                    const quality = !Number.isNaN(qNum) && qNum > 0 ? `${qNum}p` : (item.label ? String(item.label) : 'Auto');
                    return {
                        url: streamUrl,
                        server: `FusionMovies - ${serverName.replace('_', ' ').toUpperCase()} (${quality})`,
                        quality,
                        type: item.type || (streamUrl.includes('.m3u8') ? 'hls' : 'mp4'),
                        headers: {
                            'User-Agent': USER_AGENT,
                            Referer: `${BASE_URL}/`,
                            Origin: BASE_URL,
                        },
                        skipProxy: false,
                        _rank: Number.isNaN(qNum) ? 0 : qNum,
                    };
                }).filter(Boolean);
            })
        );

        const allStreams = [];
        const seenUrls = new Set();
        for (const r of serverResults) {
            if (r.status !== 'fulfilled') continue;
            for (const sItem of r.value) {
                if (seenUrls.has(sItem.url)) continue;
                seenUrls.add(sItem.url);
                allStreams.push(sItem);
            }
        }

        allStreams.sort((a, b) => b._rank - a._rank);
        const cleaned = allStreams.map(({ _rank, ...rest }) => rest);

        return formatStreamResult(cleaned);
    } catch {
        return null;
    }
}