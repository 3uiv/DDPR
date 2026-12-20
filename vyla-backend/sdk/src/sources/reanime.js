import crypto from 'node:crypto';
import {
    cleanTitle,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    tmdbToAnilist,
} from '../utils/helpers.js';

const REANIME_BASE = 'https://reanime.cz';
const FLIXCLOUD_BASE = 'https://flixcloud.cc';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

function sha256Hex(input) {
    return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function deriveFieldNames(seed) {
    let e = seed;
    for (let i = 0; i < 3; i++) e = sha256Hex(e + String(i));
    let a = e;
    for (let i = 0; i < 3; i++) a = sha256Hex(a + String(i));
    return {
        keyField: `kf_${e.substring(8, 16)}`,
        ivField: `ivf_${e.substring(16, 24)}`,
        tokenField: `${e.substring(48, 64)}_${e.substring(56, 64)}`,
        keyFrag2Field: `${a.substring(0, 16)}_${a.substring(16, 24)}`,
    };
}

function extractJsField(html, fieldName) {
    const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:["']${escaped}["']|(?:^|[{,\\s])${escaped})\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm');
    const match = html.match(re);
    if (!match) return null;
    try {
        return JSON.parse(`"${match[1]}"`);
    } catch {
        return match[1];
    }
}

async function runWasmDecrypt(wPayloadB64, frag1, frag2, tokenKey, seedInt) {
    const wasmBytes = Buffer.from(wPayloadB64, 'base64');
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const exports = instance.exports;
    const memory = exports.memory;
    if (memory.buffer.byteLength === 0) memory.grow(1);

    const view = new Uint8Array(memory.buffer);
    const len = frag1.length;
    const off1 = 1000;
    const off2 = off1 + len;
    const off3 = off2 + len;
    const outOff = off3 + len;

    view.set(frag1, off1);
    view.set(frag2, off2);
    view.set(tokenKey, off3);

    exports._s(seedInt);
    exports._r(off1, off2, off3, outOff, len);

    const out = new Uint8Array(len);
    out.set(view.subarray(outOff, outOff + len));
    return out;
}

async function resolveFlixCloudEmbed(embedUrl) {
    try {
        const res = await fetch(embedUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${REANIME_BASE}/`,
            },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        const html = await res.text();

        const seed = extractJsField(html, 'obfuscation_seed');
        const wPayload = extractJsField(html, 'w_payload');
        if (!seed || !wPayload) return null;

        const fields = deriveFieldNames(seed);
        const frag1B64 = extractJsField(html, fields.keyField);
        const ivB64 = extractJsField(html, fields.ivField);
        const frag2B64 = extractJsField(html, fields.keyFrag2Field);
        const tokenRef = extractJsField(html, fields.tokenField);
        if (!frag1B64 || !ivB64 || !frag2B64 || !tokenRef) return null;

        const embedOrigin = new URL(embedUrl).origin || FLIXCLOUD_BASE;
        const tokenRes = await fetch(`${embedOrigin}/api/m3u8/${encodeURIComponent(tokenRef)}`, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: embedUrl,
                Origin: embedOrigin,
                Accept: 'application/json',
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!tokenRes.ok) return null;
        const tokenData = await tokenRes.json();

        const vidKey = sha256Hex(`${tokenRef}vid`).substring(0, 10);
        const keyKey = sha256Hex(`${tokenRef}key`).substring(0, 10);
        const encVidB64 = tokenData?.[vidKey];
        const keyFrag3B64 = tokenData?.[keyKey];
        if (!encVidB64 || !keyFrag3B64) return null;

        const frag1 = new Uint8Array(Buffer.from(frag1B64, 'base64'));
        const frag2 = new Uint8Array(Buffer.from(frag2B64, 'base64'));
        const frag3 = new Uint8Array(Buffer.from(keyFrag3B64, 'base64'));
        const seedInt = parseInt(seed.substring(0, 8), 16);

        const rawKey = await runWasmDecrypt(wPayload, frag1, frag2, frag3, seedInt);
        const derived = crypto.pbkdf2Sync(Buffer.from(rawKey), Buffer.from(seed, 'utf8'), 1000, 32, 'sha256');
        for (let i = 0; i < 32; i++) {
            derived[i] ^= seed.charCodeAt(i % seed.length);
        }
        const aesKey = crypto.createHash('sha256').update(derived).digest();
        const iv = Buffer.from(ivB64, 'base64');
        const ciphertext = Buffer.from(encVidB64, 'base64');

        const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
        const m3u8Url = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8').trim();
        if (!m3u8Url || !m3u8Url.startsWith('http')) return null;

        return m3u8Url;
    } catch {
        return null;
    }
}

async function searchReanimeAnilistId(titles, year, isTv) {
    const targetFormat = isTv ? 'TV' : 'MOVIE';
    for (const q of titles.slice(0, 3)) {
        try {
            const res = await fetch(`${REANIME_BASE}/api/v1/search?limit=5&typeahead=1&q=${encodeURIComponent(q)}`, {
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: `${REANIME_BASE}/`,
                    Cookie: 'APP_LOCALE=en',
                },
                signal: AbortSignal.timeout(6000),
            });
            if (!res.ok) continue;
            const data = await res.json();
            const results = Array.isArray(data?.results) ? data.results : [];
            const targetNorm = cleanTitle(q);
            let best = null;
            let bestScore = -1;

            for (const item of results) {
                if (!item?.anilist_id) continue;
                const candTitles = [item.title?.english, item.title?.romaji, item.title?.native].filter(Boolean);
                let score = 0;
                if (candTitles.some(t => cleanTitle(t) === targetNorm)) score += 5;
                else if (candTitles.some(t => cleanTitle(t).includes(targetNorm) || targetNorm.includes(cleanTitle(t)))) score += 3;
                else continue;

                if (item.format === targetFormat) score += 2;
                if (year && item.season_year && Math.abs(item.season_year - year) <= 1) score += 2;
                if (score > bestScore) {
                    bestScore = score;
                    best = item.anilist_id;
                }
            }
            if (best) return best;
        } catch { }
    }
    return null;
}

async function fetchMalId(anilistId) {
    try {
        const res = await fetch('https://graphql.anilist.co', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify({
                query: 'query ($id: Int) { Media(id: $id, type: ANIME) { idMal } }',
                variables: { id: Number(anilistId) },
            }),
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        const json = await res.json();
        return json?.data?.Media?.idMal || null;
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk, audio } = args || {};
    const isTv = s != null && e != null;
    const ep = isTv ? (Number(e) || 1) : 1;

    try {
        const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
        if (!meta?.isAnime) return null;
        const titles = meta.titles?.length ? meta.titles : (meta.title ? [meta.title] : []);
        if (!titles.length) return null;

        let anilistId = await tmdbToAnilist(id, isTv ? 'tv' : 'movie', s, titles, meta.year);
        if (!anilistId) {
            anilistId = await searchReanimeAnilistId(titles, meta.year, isTv);
        }
        if (!anilistId) return null;

        const malId = await fetchMalId(anilistId);
        const malParam = malId ? `?mal=${malId}` : '';
        const serversRes = await fetch(`${REANIME_BASE}/api/flix/${anilistId}/${ep}${malParam}`, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${REANIME_BASE}/`,
                Cookie: 'APP_LOCALE=en',
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!serversRes.ok) return null;

        const serversData = await serversRes.json();
        const rawServers = Array.isArray(serversData?.servers) ? serversData.servers : [];
        if (!serversData?.success || !rawServers.length) return null;

        const uniqueServers = [];
        const seenEmbeds = new Set();
        const sortedServers = [...rawServers].sort((a, b) => {
            const aMatch = a.dataType === audio ? 0 : 1;
            const bMatch = b.dataType === audio ? 0 : 1;
            return aMatch - bMatch;
        });

        for (const srv of sortedServers) {
            if (!srv?.dataLink || seenEmbeds.has(srv.dataLink)) continue;
            seenEmbeds.add(srv.dataLink);
            uniqueServers.push(srv);
        }

        const resolved = await Promise.all(
            uniqueServers.map(async (srv) => {
                const url = await resolveFlixCloudEmbed(srv.dataLink);
                if (!url) return null;
                const embedOrigin = new URL(srv.dataLink).origin || FLIXCLOUD_BASE;
                return {
                    url,
                    server: `ReAnime - ${srv.serverName || 'HD'}`,
                    quality: 'Auto',
                    type: url.includes('.m3u8') ? 'hls' : 'mp4',
                    audio: srv.dataType || 'sub',
                    headers: {
                        'User-Agent': USER_AGENT,
                        Referer: `${embedOrigin}/`,
                        Origin: embedOrigin,
                    },
                };
            })
        );

        return formatStreamResult(resolved.filter(Boolean));
    } catch {
        return null;
    }
}