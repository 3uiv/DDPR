import {
    cleanTitle,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    USER_AGENT,
} from '../utils/helpers.js';

const BASE_URL = 'https://kidekhbohd.me';
const CONFIG_TTL_MS = 30 * 60 * 1000;

const FALLBACK_CONFIG = {
    supabaseUrl: 'https://yhsuwjivivlnjvmaeyad.supabase.co',
    supabaseKey: 'sb_publishable_Y_LqEenJl53tKmt0cnGSWA_jgASs7Kz',
    streamSecret: 'KiDekhboHD_Stream_2026_SecureLink',
};

let cachedConfig = null;
let cachedAt = 0;
let configPromise = null;

async function getLiveConfig(forceRefresh = false) {
    if (!forceRefresh && cachedConfig && Date.now() - cachedAt < CONFIG_TTL_MS) {
        return cachedConfig;
    }
    if (!forceRefresh && configPromise) return configPromise;

    configPromise = (async () => {
        try {
            const htmlRes = await fetch(`${BASE_URL}/`, {
                headers: { 'User-Agent': USER_AGENT },
                signal: AbortSignal.timeout(8000),
            });
            if (!htmlRes.ok) throw new Error(`HTTP ${htmlRes.status}`);
            const html = await htmlRes.text();

            const dcMatch = html.match(/(\/assets\/DataContext-[^"']+\.js)/i);
            const idxMatch = html.match(/(\/assets\/index-[^"']+\.js)/i);

            let supabaseUrl = '';
            let supabaseKey = '';
            let streamSecret = '';

            if (dcMatch?.[1]) {
                const dcRes = await fetch(`${BASE_URL}${dcMatch[1]}`, {
                    headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
                    signal: AbortSignal.timeout(8000),
                });
                if (dcRes.ok) {
                    const dcJs = await dcRes.text();
                    supabaseUrl = dcJs.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i)?.[0] || '';
                    supabaseKey = dcJs.match(/(?:sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/)?.[0] || '';
                }
            }

            if (idxMatch?.[1]) {
                const idxRes = await fetch(`${BASE_URL}${idxMatch[1]}`, {
                    headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
                    signal: AbortSignal.timeout(8000),
                });
                if (idxRes.ok) {
                    const idxJs = await idxRes.text();
                    const detailMatch = idxJs.match(/(\/assets\/MediaDetailPage-[^"']+\.js)/i);
                    if (detailMatch?.[1]) {
                        const mdRes = await fetch(`${BASE_URL}${detailMatch[1]}`, {
                            headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_URL}/` },
                            signal: AbortSignal.timeout(8000),
                        });
                        if (mdRes.ok) {
                            const mdJs = await mdRes.text();
                            streamSecret = mdJs.match(/[\`'"]([A-Za-z0-9_]+SecureLink[^`'"]*)[\`'"]/)?.[1] || '';
                        }
                    }
                }
            }

            cachedConfig = {
                supabaseUrl: supabaseUrl || FALLBACK_CONFIG.supabaseUrl,
                supabaseKey: supabaseKey || FALLBACK_CONFIG.supabaseKey,
                streamSecret: streamSecret || FALLBACK_CONFIG.streamSecret,
            };
            cachedAt = Date.now();
            return cachedConfig;
        } catch {
            return cachedConfig || FALLBACK_CONFIG;
        } finally {
            configPromise = null;
        }
    })();

    return configPromise;
}

function encodeStreamToken(payload, secret) {
    const obj = {};
    if (payload.u) obj.u = payload.u;
    if (payload.e) obj.e = payload.e;
    if (payload.d) obj.d = payload.d;
    if (payload.r) obj.r = payload.r;
    if (payload.h) obj.h = payload.h;
    if (payload.exp) obj.exp = payload.exp;

    const jsonBytes = Buffer.from(JSON.stringify(obj), 'utf8');
    const keyBytes = Buffer.from(secret, 'utf8');
    const out = Buffer.allocUnsafe(jsonBytes.length);

    for (let i = 0; i < jsonBytes.length; i++) {
        out[i] = jsonBytes[i] ^ keyBytes[i % keyBytes.length];
    }

    return out.toString('base64url');
}

function extractEmbedSrc(raw) {
    const trimmed = String(raw || '').trim();
    return trimmed.match(/src=["']([^"']+)["']/i)?.[1]?.trim() || trimmed;
}

function buildStreamPayload(dataId, embedUrl, rangeLine, cdnHost) {
    const src = extractEmbedSrc(embedUrl);
    const dId = String(dataId || '').trim();
    if (!src && !dId) return null;

    if (/rumble\.com/i.test(src) || /^f(?:ww|wei)\d*\//i.test(dId) || (!/^https?:\/\//i.test(dId) && dId && !src.startsWith('http'))) {
        return {
            e: /rumble\.com/i.test(src) ? src : undefined,
            d: dId || undefined,
            r: String(rangeLine || '').trim() || undefined,
            h: String(cdnHost || '').trim() || undefined,
        };
    }

    return { u: src || dId };
}

function stripBaseTitle(rawTitle) {
    const t = String(rawTitle || '').trim();
    if (!t) return '';
    return t
        .replace(/\s*-\s*KiDekhboHD\s*$/i, '')
        .replace(/\s+Full Movie Download.*$/i, '')
        .replace(/\s+Download & Watch Online.*$/i, '')
        .replace(/\s+(?:Hindi|Bangla|Korean|English|Dual Audio|Multi Audio).*?(?:480p|720p|1080p|2160p|4K|WEB-DL|WEBRip|BluRay|HEVC).*$/i, '')
        .replace(/\s*\(\d{4}(?:[–-]\d{0,4})?\)\s*/g, ' ')
        .replace(/\s*\(?Season\s+\d+(?:\s*[-,&]\s*\d+)*\)?\s*$/i, '')
        .trim() || t;
}

function parseSeasonsRange(seasonLabel, title, fallbackSeason = 1) {
    const joined = `${seasonLabel || ''} ${title || ''}`;
    const rangeMatch = joined.match(/(?:season\s*)?0*(\d+)\s*[-–]\s*0*(\d+)/i);
    if (rangeMatch) {
        const start = parseInt(rangeMatch[1], 10);
        const end = parseInt(rangeMatch[2], 10);
        if (!Number.isNaN(start) && !Number.isNaN(end) && end >= start && end - start <= 50) {
            const list = [];
            for (let i = start; i <= end; i++) list.push(i);
            return list;
        }
    }
    if (joined.match(/(?:season\s*)?0*(\d+)(?:\s*,\s*0*(\d+))+/i)) {
        const nums = Array.from(joined.matchAll(/\b0*(\d+)\b/g))
            .map(m => parseInt(m[1], 10))
            .filter(n => !Number.isNaN(n) && n > 0 && n <= 50);
        if (nums.length) return [...new Set(nums)];
    }
    const single = String(seasonLabel || '').match(/(\d+)/);
    return [single ? Math.max(1, Number(single[1])) : Math.max(1, Number(fallbackSeason || 1))];
}

async function searchCatalog(cfg, pattern) {
    const url = `${cfg.supabaseUrl}/rest/v1/media_items?select=*&is_published=eq.true&title=ilike.*${encodeURIComponent(pattern)}*&order=created_at.desc&limit=25`;
    const res = await fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            apikey: cfg.supabaseKey,
            Authorization: `Bearer ${cfg.supabaseKey}`,
            Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
    });

    if (res.status === 401 || res.status === 403) {
        return { authError: true, items: [] };
    }
    if (!res.ok) return { authError: false, items: [] };

    const data = await res.json().catch(() => null);
    return { authError: false, items: Array.isArray(data) ? data : [] };
}

function scoreCatalogItem(item, primaryTitle, altTitles, targetYear, isTv, seasonNum) {
    if (!item?.title) return -1;

    const isMovieItem = item.type === 'Movies' || item.type === 'Anime Movie';
    if (isTv && isMovieItem) return -1;
    if (!isTv && !isMovieItem) return -1;

    const itemClean = cleanTitle(stripBaseTitle(item.title));
    if (!itemClean) return -1;

    const pNorm = cleanTitle(primaryTitle);
    let bestTitleScore = -1;

    if (pNorm && itemClean === pNorm) {
        bestTitleScore = 120;
    } else {
        for (const t of altTitles) {
            const tn = cleanTitle(t);
            if (!tn) continue;
            if (itemClean === tn) bestTitleScore = Math.max(bestTitleScore, 95);
            else if (itemClean.startsWith(tn) || tn.startsWith(itemClean)) bestTitleScore = Math.max(bestTitleScore, 60);
            else if (itemClean.includes(tn) || tn.includes(itemClean)) bestTitleScore = Math.max(bestTitleScore, 30);
        }
    }

    if (bestTitleScore < 0) return -1;

    let score = bestTitleScore;

    if (!isTv && targetYear && item.release_year) {
        const diff = Math.abs(Number(item.release_year) - Number(targetYear));
        if (diff === 0) score += 40;
        else if (diff === 1) score += 15;
        else score -= 30;
    }

    if (isTv) {
        const seasons = Array.isArray(item.watch_config?.seasons) ? item.watch_config.seasons : [];
        if (seasons.some(sec => Number(sec.season || 1) === seasonNum)) {
            score += 50;
        } else {
            const range = parseSeasonsRange(item.season_label, item.title, item.season_number);
            if (range.includes(seasonNum)) score += 35;
        }
    }

    return score;
}

function collectPayloads(item, isTv, seasonNum, episodeNum) {
    const wc = item.watch_config || {};
    const payloads = [];

    const extractFromBlock = (block, epIndex) => {
        const dataIds = String(block.data_ids || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const embedUrls = String(block.embed_urls || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const cdnHosts = String(block.cdn_hosts || '').split(/\r?\n/).map(s => s.trim());
        const ranges = String(block.ranges || '').split(/\r?\n/).map(s => s.trim());
        const count = Math.max(dataIds.length, embedUrls.length);

        if (count > 0) {
            if (!isTv) {
                for (let i = 0; i < count; i++) {
                    const p = buildStreamPayload(dataIds[i] || '', embedUrls[i] || '', ranges[i] || '', cdnHosts[i] || cdnHosts[0] || '');
                    if (p) payloads.push(p);
                }
            } else if (epIndex < count) {
                const p = buildStreamPayload(dataIds[epIndex] || '', embedUrls[epIndex] || '', ranges[epIndex] || '', cdnHosts[epIndex] || cdnHosts[0] || '');
                if (p) payloads.push(p);
            }
        }
    };

    if (!isTv) {
        extractFromBlock(wc, 0);
        if (!payloads.length && Array.isArray(item.episodes)) {
            for (const ep of item.episodes) {
                const rawUrl = extractEmbedSrc(ep?.url || '');
                if (rawUrl) {
                    const p = buildStreamPayload(rawUrl, ep.url, '', '');
                    if (p) payloads.push(p);
                }
            }
        }
        return payloads;
    }

    const seasons = Array.isArray(wc.seasons) ? wc.seasons : [];
    const matchedSeason = seasons.find(sec => Number(sec.season || 1) === seasonNum);

    if (matchedSeason) {
        const mode = matchedSeason.episode_display_mode === 'range' ? 'range' : 'single';
        const perGroup = Math.max(1, Number(matchedSeason.episodes_per_group || 4));
        const epIdx = mode === 'range' ? Math.floor((episodeNum - 1) / perGroup) : episodeNum - 1;
        extractFromBlock(matchedSeason, epIdx);
    } else {
        const mode = wc.episode_display_mode === 'range' ? 'range' : 'single';
        const perGroup = Math.max(1, Number(wc.episodes_per_group || 4));
        const epIdx = mode === 'range' ? Math.floor((episodeNum - 1) / perGroup) : episodeNum - 1;
        extractFromBlock(wc, epIdx);
    }

    if (!payloads.length && Array.isArray(item.episodes)) {
        const seasonEps = item.episodes.filter(ep => Number(ep?.season || 1) === seasonNum);
        const ep = seasonEps[episodeNum - 1] || (!seasonEps.length ? item.episodes[episodeNum - 1] : null);
        if (ep?.url) {
            const rawUrl = extractEmbedSrc(ep.url);
            if (rawUrl) {
                const p = buildStreamPayload(rawUrl, ep.url, '', '');
                if (p) payloads.push(p);
            }
        }
    }

    return payloads;
}

function toAbsoluteUrl(url) {
    if (!url || typeof url !== 'string') return '';
    try {
        return new URL(url, BASE_URL).href;
    } catch {
        return '';
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const seasonNum = isTv ? (parseInt(s, 10) || 1) : 1;
    const episodeNum = isTv ? (parseInt(e, 10) || 1) : 1;
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        const titles = meta?.titles?.length ? meta.titles : (meta?.title ? [meta.title] : []);
        if (!titles.length) return null;

        let cfg = await getLiveConfig(false);

        const patterns = [];
        for (const t of titles.slice(0, 3)) {
            if (t && !patterns.includes(t)) patterns.push(t);
            const words = t.split(/[^a-zA-Z0-9]+/).filter(w => w.length > 2);
            if (words.length >= 2) {
                const wildcard = words.slice(0, 3).join('*');
                if (!patterns.includes(wildcard)) patterns.push(wildcard);
            }
        }

        const candidateMap = new Map();
        for (const pat of patterns.slice(0, 4)) {
            let res = await searchCatalog(cfg, pat);
            if (res.authError) {
                cfg = await getLiveConfig(true);
                res = await searchCatalog(cfg, pat);
            }
            for (const item of res.items) {
                if (item?.id && !candidateMap.has(item.id)) {
                    candidateMap.set(item.id, item);
                }
            }
            if (candidateMap.size > 0) break;
        }

        if (!candidateMap.size) return null;

        let bestItem = null;
        let bestScore = -1;
        for (const item of candidateMap.values()) {
            const sc = scoreCatalogItem(item, meta?.title || titles[0], titles, meta?.year, isTv, seasonNum);
            if (sc > bestScore) {
                bestScore = sc;
                bestItem = item;
            }
        }

        if (!bestItem) return null;

        const payloads = collectPayloads(bestItem, isTv, seasonNum, episodeNum);
        if (!payloads.length) return null;

        const slug = bestItem.slug || bestItem.short_code || bestItem.id;
        const referer = `${BASE_URL}/link/${slug}`;

        const infoResults = await Promise.allSettled(
            payloads.map(async payload => {
                const token = encodeStreamToken(payload, cfg.streamSecret);
                const res = await fetch(`${BASE_URL}/link/s/${token}/info`, {
                    headers: {
                        'User-Agent': USER_AGENT,
                        Accept: '*/*',
                        Referer: referer,
                    },
                    signal: AbortSignal.timeout(10000),
                });
                if (!res.ok) return null;
                return await res.json().catch(() => null);
            })
        );

        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        const allUrls = [];
        const seen = new Set();

        for (const r of infoResults) {
            if (r.status !== 'fulfilled' || !r.value) continue;
            const info = r.value;
            if (info.mode === 'unavailable' || info.mode === 'external') continue;

            const type = info.mode === 'mp4' ? 'mp4' : 'hls';

            if (Array.isArray(info.qualities) && info.qualities.length > 0) {
                const sortedQualities = [...info.qualities].sort(
                    (a, b) => (Number(b.height) || 0) - (Number(a.height) || 0)
                );
                for (const q of sortedQualities) {
                    const qUrl = toAbsoluteUrl(q?.url);
                    if (!qUrl || seen.has(qUrl)) continue;
                    seen.add(qUrl);
                    const qLabel = q.label || (q.height ? `${q.height}p` : 'Auto');
                    allUrls.push({
                        url: qUrl,
                        server: `KiDekhboHD - ${qLabel}`,
                        quality: qLabel,
                        type,
                        headers: playbackHeaders,
                    });
                }
            }

            const masterUrl = toAbsoluteUrl(info.masterUrl);
            if (masterUrl && !seen.has(masterUrl)) {
                seen.add(masterUrl);
                allUrls.push({
                    url: masterUrl,
                    server: 'KiDekhboHD - Auto',
                    quality: 'Auto',
                    type,
                    headers: playbackHeaders,
                });
            }
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}