import crypto from 'node:crypto';
import {
    cleanTitle,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    USER_AGENT,
} from '../utils/helpers.js';

const YESMOVIES_BASE = 'https://ww2.yesmovies.ag';
const PLOYAN_BASE = 'https://ployan.me';
const VIDARA_BASE = 'https://giobeqw.com';
const SECRET_KEY = 'player';
const SERVERS = ['1', '3', '5', '2', '4'];

function encryptPloyan(plaintext) {
    const salt = crypto.randomBytes(8);
    const iv = crypto.randomBytes(12);
    const key = crypto.pbkdf2Sync(SECRET_KEY, salt, 1000, 32, 'sha256');
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${salt.toString('hex')}-${iv.toString('hex')}-${Buffer.concat([enc, tag]).toString('hex')}`;
}

function decryptPloyan(payload) {
    try {
        const parts = String(payload || '').split('-');
        if (parts.length !== 3) return null;
        const salt = Buffer.from(parts[0], 'hex');
        const iv = Buffer.from(parts[1], 'hex');
        const raw = Buffer.from(parts[2], 'hex');
        if (raw.length <= 16) return null;
        const key = crypto.pbkdf2Sync(SECRET_KEY, salt, 1000, 32, 'sha256');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(raw.subarray(raw.length - 16));
        return Buffer.concat([
            decipher.update(raw.subarray(0, raw.length - 16)),
            decipher.final(),
        ]).toString('utf8');
    } catch {
        return null;
    }
}

async function searchYesMovies(query) {
    try {
        const res = await fetch(
            `${YESMOVIES_BASE}/searching?q=${encodeURIComponent(query)}&limit=40&offset=0`,
            {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: '*/*',
                    Referer: `${YESMOVIES_BASE}/search.html?q=${encodeURIComponent(query)}`,
                    Cookie: 'srv=1',
                },
                signal: AbortSignal.timeout(8000),
            }
        );
        if (!res.ok) return [];
        const json = await res.json().catch(() => null);
        return Array.isArray(json?.data) ? json.data : [];
    } catch {
        return [];
    }
}

function pickBestItem(items, titles, targetYear, isTv, seasonNum) {
    const expectedType = isTv ? 's' : 'm';
    const filtered = items.filter(it => it && it.d === expectedType && it.s && it.t);
    if (!filtered.length) return null;

    const cleanTargets = titles.map(t => cleanTitle(t)).filter(Boolean);
    let best = null;
    let bestScore = -1;

    for (const item of filtered) {
        if (isTv && Number(item.n) !== seasonNum) continue;

        const baseTitle = String(item.t).replace(/\s*-\s*Season\s*\d+$/i, '').trim();
        const itemNorm = cleanTitle(baseTitle);
        if (!itemNorm) continue;

        let score = -1;
        for (const target of cleanTargets) {
            if (itemNorm === target) score = Math.max(score, 100);
            else if (itemNorm.startsWith(target) || target.startsWith(itemNorm)) score = Math.max(score, 60);
            else if (itemNorm.includes(target) || target.includes(itemNorm)) score = Math.max(score, 30);
        }

        if (score < 0) continue;

        if (!isTv && targetYear && item.y) {
            const diff = Math.abs(Number(item.y) - Number(targetYear));
            if (diff === 0) score += 40;
            else if (diff === 1) score += 15;
            else score -= 30;
        }

        if (score > bestScore) {
            bestScore = score;
            best = item;
        }
    }

    return best;
}

async function resolveVidara(rawLink, serverNum) {
    let filecode = '';
    let fallbackOrigin = '';

    const cleanLink = rawLink.includes('-')
        ? rawLink.substring(0, rawLink.lastIndexOf('-'))
        : rawLink;

    if (/^https?:\/\//i.test(cleanLink)) {
        try {
            const u = new URL(cleanLink);
            fallbackOrigin = u.origin;
            filecode = u.pathname.split('/').filter(Boolean).pop() || '';
        } catch {
            return null;
        }
    } else {
        filecode = cleanLink;
    }

    if (!filecode || !/^[A-Za-z0-9_-]+$/.test(filecode)) return null;

    const hosts = [VIDARA_BASE];
    if (fallbackOrigin && fallbackOrigin !== VIDARA_BASE) {
        hosts.push(fallbackOrigin);
    }

    for (const host of hosts) {
        try {
            const res = await fetch(`${host}/api/stream`, {
                method: 'POST',
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: '*/*',
                    'Content-Type': 'application/json',
                    Origin: host,
                    Referer: `${host}/e/${filecode}`,
                },
                body: JSON.stringify({
                    filecode,
                    device: 'web',
                    codecs: ['h265', 'av1'],
                }),
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) continue;
            const data = await res.json().catch(() => null);
            const streamUrl = data?.streaming_url;
            if (typeof streamUrl === 'string' && streamUrl.startsWith('http')) {
                return {
                    url: streamUrl,
                    server: `YesMovies - Server ${serverNum}`,
                    quality: 'Auto',
                    type: streamUrl.includes('.mpd') ? 'dash' : streamUrl.includes('.mp4') ? 'mp4' : 'hls',
                    headers: {
                        'User-Agent': USER_AGENT,
                        Referer: `${host}/`,
                        Origin: host,
                    },
                };
            }
        } catch { }
    }

    return null;
}

async function resolvePloyanServer(mediaId, epNum, serverNum) {
    try {
        const ts = Math.floor(Date.now() / 1000);
        const token = encryptPloyan(`${mediaId}+${epNum}+${serverNum}+${ts}`);
        const res = await fetch(`${PLOYAN_BASE}/get/${token}`, {
            headers: {
                'User-Agent': USER_AGENT,
                Accept: '*/*',
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (!data || data.code !== 200 || !data.info) return null;

        if (data.mode === 'direct') {
            return {
                url: `${PLOYAN_BASE}/hls/${data.info}/master.m3u8`,
                server: `YesMovies - Direct ${serverNum}`,
                quality: 'Auto',
                type: 'hls',
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: `${PLOYAN_BASE}/`,
                    Origin: PLOYAN_BASE,
                },
            };
        }

        if (data.mode === 'embed' && serverNum !== '2' && serverNum !== '4') {
            const decrypted = decryptPloyan(data.info);
            if (!decrypted) return null;
            return await resolveVidara(decrypted, serverNum);
        }

        return null;
    } catch {
        return null;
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
        const titles = meta?.titles?.length ? meta.titles : (meta?.title ? [meta.title] : []);
        if (!titles.length) return null;

        const queries = [];
        if (isTv) queries.push(`${titles[0]} Season ${seasonNum}`);
        for (const t of titles.slice(0, 3)) {
            if (!queries.includes(t)) queries.push(t);
        }

        let match = null;
        for (const q of queries) {
            const items = await searchYesMovies(q);
            match = pickBestItem(items, titles, meta?.year, isTv, seasonNum);
            if (match) break;
        }

        if (!match?.s) return null;

        const idMatch = String(match.s).match(/-(\d+)$/);
        const mediaId = idMatch?.[1];
        if (!mediaId) return null;

        const settled = await Promise.allSettled(
            SERVERS.map(srv => resolvePloyanServer(mediaId, epNum, srv))
        );

        const allUrls = [];
        const seen = new Set();

        for (const r of settled) {
            if (r.status !== 'fulfilled' || !r.value?.url || seen.has(r.value.url)) continue;
            seen.add(r.value.url);
            allUrls.push(r.value);
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}