import {
    cleanTitle,
    decodeHtml,
    extractAnchors,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    stripTags,
} from '../utils/helpers.js';

const BASE_URL = 'https://anikoto.cz';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const ENC_DEC_API = 'https://enc-dec.app/api';

const ANIKOTO_HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    Cookie: 'country_code=US',
};

const MEGAPLAY_HEADERS = {
    'User-Agent': USER_AGENT,
    Origin: 'https://megaplay.buzz',
    Referer: 'https://megaplay.buzz/',
    'X-Requested-With': 'XMLHttpRequest',
};

function parseSearchCards(html) {
    const listIdx = html.indexOf('id="list-items"');
    const section = listIdx !== -1 ? html.slice(listIdx) : html;
    const chunks = section.split(/<div\s+class="item\s*"[^>]*>/i).slice(1);
    const cards = [];

    for (const chunk of chunks) {
        const tipMatch = chunk.match(/\bdata-tip\s*=\s*"(\d+)"/i);
        const nameMatch = chunk.match(/<a\b[^>]*\bclass\s*=\s*"[^"]*\bname\b[^"]*"[^>]*href\s*=\s*"([^"]+)"([^>]*)>([\s\S]*?)<\/a>/i);
        if (!nameMatch) continue;

        const href = decodeHtml(nameMatch[1]).trim();
        const attrs = nameMatch[2] || '';
        const jpMatch = attrs.match(/\bdata-jp\s*=\s*"([^"]*)"/i);
        const title = stripTags(nameMatch[3]).trim();
        const jpTitle = jpMatch ? decodeHtml(jpMatch[1]).trim() : '';
        const typeMatch = chunk.match(/<div\s+class="right">([\s\S]*?)<\/div>/i);
        const mediaFormat = typeMatch ? stripTags(typeMatch[1]).trim().toUpperCase() : '';

        cards.push({
            animeId: tipMatch ? tipMatch[1] : null,
            href: href.startsWith('http') ? href : `${BASE_URL}${href.startsWith('/') ? '' : '/'}${href}`,
            title,
            jpTitle,
            mediaFormat,
        });
    }

    return cards;
}

function scoreCard(card, titles, isTv, seasonNum) {
    const candTitles = [card.title, card.jpTitle].filter(Boolean);
    const candNorms = candTitles.map(t => cleanTitle(t));
    let bestTitleScore = -1;

    for (const target of titles) {
        const targetNorm = cleanTitle(target);
        if (!targetNorm) continue;
        for (const cn of candNorms) {
            if (cn === targetNorm) bestTitleScore = Math.max(bestTitleScore, 100);
            else if (cn.startsWith(targetNorm) || targetNorm.startsWith(cn)) bestTitleScore = Math.max(bestTitleScore, 60);
            else if (cn.includes(targetNorm)) bestTitleScore = Math.max(bestTitleScore, 30);
        }
    }

    if (bestTitleScore < 0) return -1;

    let score = bestTitleScore;
    const fmt = card.mediaFormat;
    if (isTv) {
        if (fmt === 'TV' || fmt === 'ONA' || fmt === 'OVA') score += 25;
        else if (fmt === 'MOVIE') score -= 40;
    } else {
        if (fmt === 'MOVIE') score += 25;
        else if (fmt === 'TV') score -= 30;
    }

    const joined = candTitles.join(' ');
    if (isTv && seasonNum > 1) {
        const sRe = new RegExp(`(?:season\\s*${seasonNum}|${seasonNum}(?:nd|rd|th)\\s*season|part\\s*${seasonNum})\\b`, 'i');
        if (sRe.test(joined)) score += 60;
    } else if (isTv && seasonNum === 1) {
        if (/(?:season\s*[2-9]|\d+(?:nd|rd|th)\s*season|part\s*[2-9]|movie\s*\d+|recap|special)/i.test(joined)) {
            score -= 35;
        }
    }

    return score;
}

async function fetchMegaPlaySources(origin, contentId, embedUrl) {
    const reqHeaders = {
        ...MEGAPLAY_HEADERS,
        Origin: origin,
        Referer: embedUrl,
    };
    let sParam = '';
    try {
        sParam = new URL(embedUrl).searchParams.get('s') || '';
    } catch { }
    const candidates = [
        `${origin}/stream/getSources?id=${encodeURIComponent(contentId)}&platform=OTHER&st=other`,
        ...(sParam && sParam !== 'other'
            ? [`${origin}/stream/getSources?id=${encodeURIComponent(contentId)}&platform=OTHER&st=${encodeURIComponent(sParam)}`]
            : []),
        `${origin}/stream/getSources?id=${encodeURIComponent(contentId)}&platform=OTHER`,
    ];
    for (const url of candidates) {
        try {
            const res = await fetch(url, {
                headers: reqHeaders,
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) continue;
            const json = await res.json();
            if (json?.enc) return json.enc;
        } catch { }
    }
    return null;
}

async function resolveMegaPlay(embedUrl) {
    try {
        const origin = new URL(embedUrl).origin;
        const pageRes = await fetch(embedUrl, {
            headers: {
                ...MEGAPLAY_HEADERS,
                Origin: origin,
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!pageRes.ok) return [];
        const html = await pageRes.text();

        const titleMatch = html.match(/<title>(?:File (\d+)|Error) - MegaPlay<\/title>/i);
        const dataIdMatch = html.match(/\bdata-id\s*=\s*["'](\d+)["']/i);
        const fileIdMatch = html.match(/\bfileId["']?\s*[:=]\s*["']?(\d+)/i);
        const contentId = titleMatch?.[1] || dataIdMatch?.[1] || fileIdMatch?.[1];
        if (!contentId) return [];

        const enc = await fetchMegaPlaySources(origin, contentId, embedUrl);
        if (!enc) return [];

        const decRes = await fetch(`${ENC_DEC_API}/dec-megaplay`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: enc }),
            signal: AbortSignal.timeout(8000),
        });
        if (!decRes.ok) return [];
        const decData = await decRes.json();
        if (decData?.status !== 200 || !decData?.result) return [];

        const result = decData.result;
        const urls = [];

        if (Array.isArray(result.sources)) {
            for (const s of result.sources) {
                const u = s?.file || s?.url;
                if (typeof u === 'string' && u.startsWith('http')) {
                    urls.push({
                        url: u,
                        quality: s.label || 'Auto',
                        type: s.type || (u.includes('.m3u8') ? 'hls' : 'mp4'),
                    });
                }
            }
        } else {
            const u = typeof result === 'string' ? result : (result.sources || result.file || result.url);
            if (typeof u === 'string' && u.startsWith('http')) {
                urls.push({
                    url: u,
                    quality: 'Auto',
                    type: u.includes('.m3u8') ? 'hls' : 'mp4',
                });
            }
        }

        return urls;
    } catch {
        return [];
    }
}

export async function getStream(args) {
    const { id, s, e, sdk, audio } = args || {};
    const isTv = s != null && e != null;
    const seasonNum = isTv ? (Number(s) || 1) : 1;
    const epNum = isTv ? (Number(e) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        if (!meta?.isAnime) return null;
        const titles = meta.titles?.length ? meta.titles : (meta.title ? [meta.title] : []);
        if (!titles.length) return null;

        const queries = [];
        if (isTv && seasonNum > 1) {
            queries.push(`${titles[0]} Season ${seasonNum}`);
        }
        queries.push(titles[0]);

        let bestCard = null;
        let bestScore = -1;

        for (const q of queries) {
            const filterUrl = `${BASE_URL}/filter?keyword=${encodeURIComponent(q)}`;
            const searchRes = await fetch(filterUrl, {
                headers: ANIKOTO_HEADERS,
                signal: AbortSignal.timeout(8000),
            });
            if (!searchRes.ok) continue;
            const searchHtml = await searchRes.text();
            const cards = parseSearchCards(searchHtml);

            for (const card of cards) {
                const sc = scoreCard(card, titles, isTv, seasonNum);
                if (sc > bestScore) {
                    bestScore = sc;
                    bestCard = card;
                }
            }
            if (bestScore >= 100) break;
        }

        if (!bestCard) return null;

        let animeId = bestCard.animeId;
        if (!animeId) {
            const watchRes = await fetch(bestCard.href, {
                headers: ANIKOTO_HEADERS,
                signal: AbortSignal.timeout(8000),
            });
            if (!watchRes.ok) return null;
            const watchHtml = await watchRes.text();
            const idMatch = watchHtml.match(/\bid="watch-main"[^>]*\bdata-id="(\d+)"/i);
            animeId = idMatch?.[1] || null;
        }
        if (!animeId) return null;

        const ajaxHeaders = {
            ...ANIKOTO_HEADERS,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            Referer: bestCard.href,
            'X-Requested-With': 'XMLHttpRequest',
        };

        const epListRes = await fetch(`${BASE_URL}/ajax/episode/list/${animeId}?style=&vrf=`, {
            headers: ajaxHeaders,
            signal: AbortSignal.timeout(8000),
        });
        if (!epListRes.ok) return null;
        const epListJson = await epListRes.json();
        if (epListJson?.status !== 200 || !epListJson?.result) return null;

        let targetIds = null;
        const epTagRe = /<a\b([^>]*)>/gi;
        let em;
        while ((em = epTagRe.exec(epListJson.result)) !== null) {
            const attrs = em[1];
            const numMatch = attrs.match(/\bdata-num\s*=\s*["']([^"']+)["']/i);
            const slugMatch = attrs.match(/\bdata-slug\s*=\s*["']([^"']+)["']/i);
            const idsMatch = attrs.match(/\bdata-ids\s*=\s*["']([^"']+)["']/i);
            if (!idsMatch) continue;
            const num = Number(numMatch?.[1] ?? slugMatch?.[1]);
            if (num === epNum) {
                targetIds = decodeHtml(idsMatch[1]);
                break;
            }
        }
        if (!targetIds) return null;

        const srvListRes = await fetch(`${BASE_URL}/ajax/server/list?servers=${encodeURIComponent(targetIds)}`, {
            headers: ajaxHeaders,
            signal: AbortSignal.timeout(8000),
        });
        if (!srvListRes.ok) return null;
        const srvListJson = await srvListRes.json();
        if (srvListJson?.status !== 200 || !srvListJson?.result) return null;

        const servers = [];
        const typeRe = /<div\b[^>]*\bdata-type="(sub|dub|softsub)"[^>]*>([\s\S]*?)<\/div>/gi;
        let tm;
        while ((tm = typeRe.exec(srvListJson.result)) !== null) {
            const dataType = tm[1].toLowerCase();
            const liRe = /<li\b([^>]*)>([\s\S]*?)<\/li>/gi;
            let lm;
            while ((lm = liRe.exec(tm[2])) !== null) {
                const linkMatch = lm[1].match(/\bdata-link-id="([^"]+)"/i);
                if (!linkMatch) continue;
                servers.push({
                    linkId: linkMatch[1],
                    dataType,
                    serverName: stripTags(lm[2]).trim(),
                });
            }
        }

        if (!servers.length) return null;

        servers.sort((a, b) => {
            const aMatch = a.dataType === audio ? 0 : 1;
            const bMatch = b.dataType === audio ? 0 : 1;
            return aMatch - bMatch;
        });

        const resolvedStreams = await Promise.all(
            servers.map(async (srv) => {
                try {
                    const srvRes = await fetch(`${BASE_URL}/ajax/server?get=${encodeURIComponent(srv.linkId)}`, {
                        headers: ajaxHeaders,
                        signal: AbortSignal.timeout(8000),
                    });
                    if (!srvRes.ok) return [];
                    const srvJson = await srvRes.json();
                    const embedUrl = srvJson?.result?.url;
                    if (typeof embedUrl !== 'string' || !embedUrl.startsWith('http')) return [];

                    const label = `${srv.serverName} (${srv.dataType.toUpperCase()})`;
                    const serverLabel = `Anikoto - ${label}`;

                    if (embedUrl.includes('.m3u8') || embedUrl.includes('.mp4')) {
                        return [{
                            url: embedUrl,
                            server: serverLabel,
                            label,
                            quality: 'Auto',
                            type: embedUrl.includes('.m3u8') ? 'hls' : 'mp4',
                            audio: srv.dataType,
                            headers: {
                                'User-Agent': USER_AGENT,
                                Referer: `${BASE_URL}/`,
                            },
                        }];
                    }

                    const embedOrigin = new URL(embedUrl).origin;
                    const mpUrls = await resolveMegaPlay(embedUrl);
                    return mpUrls.map(item => ({
                        url: item.url,
                        server: serverLabel,
                        label,
                        quality: item.quality,
                        type: item.type,
                        audio: srv.dataType,
                        headers: {
                            'User-Agent': USER_AGENT,
                            Referer: `${embedOrigin}/`,
                            Origin: embedOrigin,
                        },
                    }));
                } catch {
                    return [];
                }
            })
        );

        return formatStreamResult(resolvedStreams.flat());
    } catch {
        return null;
    }
}