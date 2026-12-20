import crypto from 'node:crypto';
import {
    cleanTitle,
    decodeHtml,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    stripTags,
} from '../utils/helpers.js';

const BASE_URL = 'https://arc018.stream';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const POW_SIZE = 512;
const POW_MASK = POW_SIZE - 1;
const POW_ROUNDS = 2;
const POW_C1 = 2654435761;
const POW_C2 = 2246822519;

let byseKeyPromise = null;
const byseSessions = new Map();

function captureCookies(res, jar) {
    try {
        const raw = typeof res.headers.getSetCookie === 'function'
            ? res.headers.getSetCookie()
            : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
        for (const entry of raw) {
            const pair = String(entry).split(';')[0].trim();
            const eq = pair.indexOf('=');
            if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
        }
    } catch { }
}

function cookieHeader(jar) {
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function toBase64Url(buf) {
    return Buffer.from(buf).toString('base64url');
}

function fromBase64Url(str) {
    return Buffer.from(String(str || ''), 'base64url');
}

const rotl32 = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
const imul32 = (a, b) => Math.imul(a, b) >>> 0;

function powQuarterRound(s) {
    s[0] = (s[0] + s[1]) >>> 0;
    s[3] = rotl32(s[3] ^ s[0], 16);
    s[2] = (s[2] + s[3]) >>> 0;
    s[1] = rotl32(s[1] ^ s[2], 12);
    s[0] = (s[0] + s[1]) >>> 0;
    s[3] = rotl32(s[3] ^ s[0], 8);
    s[2] = (s[2] + s[3]) >>> 0;
    s[1] = rotl32(s[1] ^ s[2], 7);
}

function powHash(bytes) {
    const s = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
    for (let i = 0; i < bytes.length; i++) {
        s[0] = (s[0] + bytes[i]) >>> 0;
        s[0] = rotl32(s[0], 7);
        powQuarterRound(s);
    }
    for (let i = 0; i < 8; i++) powQuarterRound(s);
    const mem = new Uint32Array(POW_SIZE);
    for (let i = 0; i < POW_SIZE; i++) {
        powQuarterRound(s);
        mem[i] = (s[0] ^ s[2]) >>> 0;
    }
    for (let r = 0; r < POW_ROUNDS; r++) {
        for (let i = 0; i < POW_SIZE; i++) {
            const idx = mem[i] & POW_MASK;
            let v = (mem[i] + mem[idx]) >>> 0;
            v = rotl32(v, 13);
            v = (v ^ imul32(mem[(i + 1) & POW_MASK], POW_C1)) >>> 0;
            mem[i] = v;
            s[0] = (s[0] ^ v) >>> 0;
            powQuarterRound(s);
        }
    }
    const out = new Uint32Array(8);
    const step = POW_SIZE / 8;
    for (let i = 0; i < 8; i++) {
        powQuarterRound(s);
        let acc = s[0];
        const base = i * step;
        for (let j = 0; j < step; j++) {
            const d = mem[base + j];
            acc = (acc + d) >>> 0;
            acc = rotl32(acc, 5);
            acc = (acc ^ imul32(d, POW_C2)) >>> 0;
        }
        out[i] = (acc ^ s[2]) >>> 0;
    }
    return out;
}

function leadingZeroBits(words) {
    let total = 0;
    for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (w === 0) {
            total += 32;
            continue;
        }
        return total + Math.clz32(w);
    }
    return total;
}

function toAsciiBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 255;
    return out;
}

async function solveBysePow(nonce, difficulty, timeoutMs = 15000) {
    if (difficulty <= 0) return '0';
    const prefix = `${nonce}:`;
    const started = Date.now();
    let counter = 0;
    for (; ;) {
        for (let i = 0; i < 1024; i++) {
            if (leadingZeroBits(powHash(toAsciiBytes(`${prefix}${counter}`))) >= difficulty) {
                return String(counter);
            }
            counter++;
        }
        if (Date.now() - started > timeoutMs) return null;
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

async function getByseKeyPair() {
    if (byseKeyPromise) return byseKeyPromise;
    byseKeyPromise = (async () => {
        const subtle = crypto.webcrypto.subtle;
        const pair = await subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' },
            true,
            ['sign', 'verify']
        );
        const publicJwk = await subtle.exportKey('jwk', pair.publicKey);
        return {
            publicJwk,
            sign: async text => {
                const sig = await subtle.sign(
                    { name: 'ECDSA', hash: { name: 'SHA-256' } },
                    pair.privateKey,
                    new TextEncoder().encode(text)
                );
                return toBase64Url(new Uint8Array(sig));
            },
        };
    })().catch(err => {
        byseKeyPromise = null;
        throw err;
    });
    return byseKeyPromise;
}

function selectByseKeyParts(playback) {
    const parts = Array.isArray(playback?.key_parts) ? playback.key_parts : [];
    const ver = typeof playback?.version === 'string' ? playback.version.trim() : '';
    const vNum = parseInt(ver, 10);
    if (Number.isInteger(vNum) && vNum >= 1 && vNum <= 20) {
        const idx1 = vNum;
        const idx2 = 31 - vNum;
        if (idx1 >= 1 && idx2 >= 1 && idx1 <= parts.length && idx2 <= parts.length) {
            const picked = [parts[idx1 - 1], parts[idx2 - 1]].filter(
                p => typeof p === 'string' && p.length > 0
            );
            if (picked.length > 0) return picked;
        }
    }
    return parts;
}

function decryptBysePlayback(playback) {
    if (!playback || !Array.isArray(playback.key_parts) || !playback.key_parts.length) return null;
    const keyParts = selectByseKeyParts(playback)
        .filter(p => typeof p === 'string' && p.length > 0)
        .map(fromBase64Url);
    const key = Buffer.concat(keyParts);
    const iv = fromBase64Url(playback.iv);
    const raw = fromBase64Url(playback.payload);
    if (raw.length <= 16) return null;

    const alg = key.length === 16 ? 'aes-128-gcm' : key.length === 24 ? 'aes-192-gcm' : 'aes-256-gcm';
    const ciphertext = raw.subarray(0, raw.length - 16);
    const tag = raw.subarray(raw.length - 16);
    const decipher = crypto.createDecipheriv(alg, key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
}

async function getByseSession(embedOrigin, embedUrl) {
    const cached = byseSessions.get(embedOrigin);
    if (cached && cached.expiry - 30000 > Date.now()) {
        return cached;
    }

    const jar = new Map();
    const keyPair = await getByseKeyPair();
    const baseHeaders = {
        'User-Agent': UA,
        Accept: '*/*',
        Origin: embedOrigin,
        Referer: embedUrl,
    };

    const chalRes = await fetch(`${embedOrigin}/api/videos/access/challenge`, {
        method: 'POST',
        headers: baseHeaders,
        signal: AbortSignal.timeout(8000),
    });
    captureCookies(chalRes, jar);
    if (!chalRes.ok) return null;
    const challenge = await chalRes.json().catch(() => null);
    if (!challenge?.challenge_id || !challenge?.nonce) return null;

    const signature = await keyPair.sign(challenge.nonce);

    const attestPayload = {
        viewer_id: '',
        device_id: '',
        challenge_id: challenge.challenge_id,
        nonce: challenge.nonce,
        signature,
        public_key: keyPair.publicJwk,
        client: {
            user_agent: UA,
            platform: 'Windows',
            languages: ['en-US', 'en'],
            timezone: 'America/New_York',
            screen_width: 1920,
            screen_height: 1080,
            color_depth: 24,
            pixel_ratio: 1,
            hardware_concurrency: 8,
            device_memory: 8,
            touch_points: 0,
            pointer_type: 'fine,hover',
            extra: {
                vendor: 'Google Inc.',
            },
        },
        storage: {},
        attributes: {
            entropy: 'medium',
        },
    };

    const attestRes = await fetch(`${embedOrigin}/api/videos/access/attest`, {
        method: 'POST',
        headers: {
            ...baseHeaders,
            'Content-Type': 'application/json',
            ...(jar.size ? { Cookie: cookieHeader(jar) } : {}),
        },
        body: JSON.stringify(attestPayload),
        signal: AbortSignal.timeout(8000),
    });
    captureCookies(attestRes, jar);
    if (!attestRes.ok) return null;
    const attest = await attestRes.json().catch(() => null);
    if (!attest?.token) return null;

    const parsedExp = Date.parse(attest.expires_at);
    const session = {
        fingerprint: {
            token: attest.token,
            viewer_id: attest.viewer_id,
            device_id: attest.device_id,
            confidence: attest.confidence,
        },
        jar,
        captchaToken: null,
        captchaExpiry: 0,
        expiry: Number.isNaN(parsedExp) ? Date.now() + 300000 : parsedExp,
    };

    byseSessions.set(embedOrigin, session);
    return session;
}

async function resolveByseEmbed(server) {
    const embedUrl = server?.link;
    if (!embedUrl || typeof embedUrl !== 'string') return [];

    let parsed;
    try {
        parsed = new URL(embedUrl);
    } catch {
        return [];
    }

    const codeMatch = parsed.pathname.match(/^\/e\/([^/?#]+)/i);
    const code = codeMatch?.[1];
    if (!code) return [];

    const embedOrigin = parsed.origin;

    try {
        const session = await getByseSession(embedOrigin, embedUrl);
        if (!session) return [];

        const commonHeaders = {
            'User-Agent': UA,
            Accept: '*/*',
            'Content-Type': 'application/json',
            Origin: embedOrigin,
            Referer: embedUrl,
            'X-Embed-Origin': 'arc018.stream',
            'X-Embed-Referer': `${BASE_URL}/`,
            'X-Embed-Parent': embedUrl,
            ...(session.jar.size ? { Cookie: cookieHeader(session.jar) } : {}),
        };

        const fetchPlayback = async captchaToken => {
            const headers = {
                ...commonHeaders,
                ...(captchaToken ? { 'X-Captcha-Token': captchaToken } : {}),
            };
            const res = await fetch(`${embedOrigin}/api/videos/${encodeURIComponent(code)}/embed/playback`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ fingerprint: session.fingerprint }),
                signal: AbortSignal.timeout(10000),
            });
            captureCookies(res, session.jar);
            const data = await res.json().catch(() => null);
            return { status: res.status, ok: res.ok, data };
        };

        let activeCaptcha = session.captchaToken && session.captchaExpiry > Date.now() + 15000
            ? session.captchaToken
            : null;

        let pbRes = await fetchPlayback(activeCaptcha);

        if (!pbRes.ok && (pbRes.status === 428 || /captcha_required/i.test(String(pbRes.data?.error || '')))) {
            const capRes = await fetch(`${embedOrigin}/api/videos/${encodeURIComponent(code)}/embed/captcha`, {
                method: 'POST',
                headers: commonHeaders,
                body: JSON.stringify({ fingerprint: session.fingerprint }),
                signal: AbortSignal.timeout(8000),
            });
            captureCookies(capRes, session.jar);
            if (!capRes.ok) return [];
            const capData = await capRes.json().catch(() => null);
            if (!capData?.pow_nonce || !capData?.pow_token) return [];

            const solution = await solveBysePow(capData.pow_nonce, Number(capData.pow_difficulty) || 0, 15000);
            if (solution === null) return [];

            const verifyRes = await fetch(`${embedOrigin}/api/videos/${encodeURIComponent(code)}/embed/captcha/verify`, {
                method: 'POST',
                headers: commonHeaders,
                body: JSON.stringify({
                    pow_token: capData.pow_token,
                    solution,
                    fingerprint: session.fingerprint,
                }),
                signal: AbortSignal.timeout(8000),
            });
            captureCookies(verifyRes, session.jar);
            if (!verifyRes.ok) return [];
            const verifyData = await verifyRes.json().catch(() => null);
            if (verifyData?.status !== 'ok' || !verifyData?.token) return [];

            activeCaptcha = verifyData.token;
            session.captchaToken = activeCaptcha;
            session.captchaExpiry = Date.now() + (Number(verifyData.expires_in) || 1800) * 1000;

            pbRes = await fetchPlayback(activeCaptcha);
        }

        if (!pbRes.ok || !pbRes.data?.playback) return [];

        const decrypted = decryptBysePlayback(pbRes.data.playback);
        const sources = Array.isArray(decrypted?.sources) ? decrypted.sources : [];
        if (!sources.length) return [];

        const playbackHeaders = {
            'User-Agent': UA,
            Referer: `${embedOrigin}/`,
            Origin: embedOrigin,
        };

        return sources
            .filter(src => src?.url && typeof src.url === 'string' && src.url.startsWith('http'))
            .map(src => {
                const rawQ = src.height ? `${src.height}p` : (src.quality || src.label || 'Auto');
                const quality = /^\d+$/.test(String(rawQ)) ? `${rawQ}p` : String(rawQ);
                const mime = String(src.mime_type || '').toLowerCase();
                const type = mime.includes('mpegurl') || src.url.includes('.m3u8')
                    ? 'hls'
                    : (mime.includes('dash') || src.url.includes('.mpd') ? 'dash' : 'mp4');

                return {
                    url: src.url,
                    server: `Arc018 - ${server.name || 'Byse'} (${quality})`,
                    quality,
                    type,
                    headers: playbackHeaders,
                };
            });
    } catch {
        return [];
    }
}

function parseSearchResults(html) {
    if (!html) return [];
    const results = [];
    const seen = new Set();
    const re = /<a\b[^>]*class="[^"]*\bfilm\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;

    while ((m = re.exec(html)) !== null) {
        const href = decodeHtml(m[1]).trim();
        const inner = m[2];
        if (!href || seen.has(href)) continue;
        seen.add(href);

        const isSeries = href.includes('/watch-series/');
        const isMovie = href.includes('/watch-movie/');
        if (!isSeries && !isMovie) continue;

        const nameMatch = inner.match(/<div[^>]*class="[^"]*\bfilm-name\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        const title = nameMatch ? decodeHtml(stripTags(nameMatch[1])).trim() : '';
        if (!title) continue;

        const dotYear = inner.match(/<span[^>]*class="[^"]*\bdot\b[^"]*"[^>]*>\s*((?:19|20)\d{2})\s*<\/span>/i);
        const slugYear = href.match(/-((?:19|20)\d{2})-watch-online/i);
        const year = dotYear?.[1]
            ? parseInt(dotYear[1], 10)
            : (slugYear?.[1] ? parseInt(slugYear[1], 10) : null);

        results.push({ href, title, year, isSeries });
    }

    return results;
}

function pickBestResult(items, titles, targetYear, isTv) {
    const filtered = items.filter(item => item.isSeries === isTv);
    if (!filtered.length) return null;

    const cleanTargets = titles.map(t => cleanTitle(t)).filter(Boolean);
    let best = null;
    let bestScore = -1;

    for (const item of filtered) {
        const itemNorm = cleanTitle(item.title);
        if (!itemNorm) continue;

        let score = -1;
        for (const target of cleanTargets) {
            if (itemNorm === target) score = Math.max(score, 100);
            else if (itemNorm.startsWith(target) || target.startsWith(itemNorm)) score = Math.max(score, 60);
            else if (itemNorm.includes(target) || target.includes(itemNorm)) score = Math.max(score, 30);
        }

        if (score < 0) continue;

        if (targetYear && item.year) {
            const diff = Math.abs(item.year - targetYear);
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

function extractQuality(html) {
    const labelMatch = html.match(/label\s*:\s*["']([^"']+)["']/i);
    const raw = labelMatch?.[1] || '';
    const resMatch = raw.match(/(2160p|1440p|1080p|720p|480p|360p|4k)/i);
    if (!resMatch) return 'Auto';
    return resMatch[1].toLowerCase() === '4k' ? '2160p' : resMatch[1].toLowerCase();
}

async function resolveEmbed(server) {
    const embedUrl = server?.link;
    if (!embedUrl || typeof embedUrl !== 'string' || !embedUrl.startsWith('http')) return [];

    if (/\/e\/[^/?#]+/i.test(embedUrl)) {
        const byseStreams = await resolveByseEmbed(server);
        if (byseStreams.length) return byseStreams;
    }

    try {
        const embedOrigin = new URL(embedUrl).origin;
        const res = await fetch(embedUrl, {
            headers: {
                'User-Agent': UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return [];

        const html = await res.text();
        const fileMatch =
            html.match(/sources\s*:\s*\[\s*\{\s*file\s*:\s*['"](https?:\/\/[^'"]+)['"]/i) ||
            html.match(/file\s*:\s*['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i) ||
            html.match(/["']file["']\s*:\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i);

        if (!fileMatch?.[1]) return [];

        const streamUrl = fileMatch[1].replace(/\\\//g, '/');
        const quality = extractQuality(html);
        const type = streamUrl.includes('.mpd')
            ? 'dash'
            : streamUrl.includes('.mp4')
                ? 'mp4'
                : 'hls';

        return [{
            url: streamUrl,
            server: `Arc018 - ${server.name || 'Embed'}`,
            quality,
            type,
            headers: {
                'User-Agent': UA,
                Referer: `${embedOrigin}/`,
                Origin: embedOrigin,
            },
        }];
    } catch {
        return [];
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        const titles = meta?.titles?.length ? meta.titles : (meta?.title ? [meta.title] : []);
        if (!titles.length) return null;

        const jar = new Map();
        let match = null;

        for (const query of titles.slice(0, 3)) {
            const searchRes = await fetch(`${BASE_URL}/livesearch?q=${encodeURIComponent(query)}`, {
                headers: {
                    'User-Agent': UA,
                    Accept: '*/*',
                    Referer: `${BASE_URL}/`,
                    ...(jar.size ? { Cookie: cookieHeader(jar) } : {}),
                },
                signal: AbortSignal.timeout(8000),
            });
            captureCookies(searchRes, jar);
            if (!searchRes.ok) continue;

            const searchHtml = await searchRes.text();
            const parsed = parseSearchResults(searchHtml);
            match = pickBestResult(parsed, titles, meta?.year, isTv);
            if (match) break;
        }

        if (!match?.href) return null;

        let watchUrl = match.href;
        if (isTv) {
            const slugMatch = match.href.match(/\/watch-series\/([^/]+)/i);
            if (!slugMatch?.[1]) return null;
            const pad = n => String(n).padStart(2, '0');
            watchUrl = `${BASE_URL}/episode/${slugMatch[1]}/s${pad(s)}-e${pad(e)}/`;
        }

        const pageRes = await fetch(watchUrl, {
            headers: {
                'User-Agent': UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: `${BASE_URL}/`,
                ...(jar.size ? { Cookie: cookieHeader(jar) } : {}),
            },
            signal: AbortSignal.timeout(10000),
        });
        captureCookies(pageRes, jar);
        if (!pageRes.ok) return null;

        const pageHtml = await pageRes.text();
        const tokenMatch =
            pageHtml.match(/aria-label=["']Video player["'][^>]*\bdata-token=["']([^"']+)["']/i) ||
            pageHtml.match(/\bdata-token=["']([^"']+)["'][^>]*aria-label=["']Video player["']/i) ||
            pageHtml.match(/\bdata-token=["']([^"']{40,})["']/i);

        const token = tokenMatch?.[1];
        if (!token) return null;

        const fieldMatch = pageHtml.match(/fd\.append\(\s*["']([^"']+)["']\s*,\s*token\s*\)/);
        const fieldName = fieldMatch?.[1] || 'players_show';

        const fd = new FormData();
        fd.append(fieldName, token);

        const ajaxRes = await fetch(`${BASE_URL}/ajax/ajax.php`, {
            method: 'POST',
            headers: {
                'User-Agent': UA,
                Accept: '*/*',
                Origin: BASE_URL,
                Referer: watchUrl,
                ...(jar.size ? { Cookie: cookieHeader(jar) } : {}),
            },
            body: fd,
            signal: AbortSignal.timeout(10000),
        });
        if (!ajaxRes.ok) return null;

        const rawServers = await ajaxRes.json().catch(() => null);
        const servers = Array.isArray(rawServers) ? rawServers : (rawServers ? [rawServers] : []);
        if (!servers.length) return null;

        const resolved = await Promise.allSettled(servers.map(srv => resolveEmbed(srv)));
        const allUrls = [];
        const seen = new Set();

        for (const r of resolved) {
            if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
            for (const item of r.value) {
                if (!item?.url || seen.has(item.url)) continue;
                seen.add(item.url);
                allUrls.push(item);
            }
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}