import crypto from 'node:crypto';
import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const SITE_URL = 'https://watchly.bz';
const API_BASE = 'https://api.bittersweet.st';
const HKDF_INFO = Buffer.from('watchly-api-v1', 'utf8');
const REQ_AAD_PREFIX = Buffer.from('t:v1', 'utf8');
const RES_AAD_PREFIX = Buffer.from('r:v1', 'utf8');
const PLAYLIST_KEY = Buffer.from('awfhlaO2utRPmHpgZfcDu41jenb4HP4rIYF9XF7LlQ0=', 'base64');

const API_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${SITE_URL}/`,
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${SITE_URL}/`,
};

const CLIENT_ID = crypto.randomBytes(16);
let wasmModulePromise = null;

async function getWasmModule() {
    if (wasmModulePromise) return wasmModulePromise;
    wasmModulePromise = (async () => {
        const res = await fetch(`${API_BASE}/tanya.wasm`, {
            headers: API_HEADERS,
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) throw new Error(`WASM HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        return await WebAssembly.compile(buf);
    })().catch(err => {
        wasmModulePromise = null;
        throw err;
    });
    return wasmModulePromise;
}

async function packPayload(serverCode, isTv, id, season, episode) {
    const mod = await getWasmModule();
    const { exports } = await WebAssembly.instantiate(mod, {});
    new Uint8Array(exports.m.buffer, 24, 16).set(CLIENT_ID);
    const len = exports.p(
        serverCode,
        isTv ? 1 : 0,
        1,
        Number(id),
        season,
        episode,
        Date.now(),
        2
    );
    return Buffer.from(new Uint8Array(exports.m.buffer, 0, len));
}

function decryptPlaylist(rawText) {
    const buf = Buffer.from(String(rawText || '').trim(), 'base64');
    if (buf.length < 30 || buf[0] !== 1) return rawText;
    const iv = buf.subarray(1, 13);
    const ciphertext = buf.subarray(13, buf.length - 16);
    const tag = buf.subarray(buf.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', PLAYLIST_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function serverPriority(srv) {
    const desc = String(srv?.description || '').toLowerCase();
    const name = String(srv?.name || '').toLowerCase();
    let score = 0;
    if (srv?.['4k']) score += 100;
    if (desc.includes('multi audio')) score += 50;
    else if (desc.includes('original')) score += 40;
    else if (desc.includes('german') || desc.includes('russian') || desc.includes('french')) score -= 50;
    if (name === 'mercury') score += 10;
    return score;
}

async function resolveServer(srv, id, isTv, season, episode) {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const clientPub = ecdh.getPublicKey();

    const taRes = await fetch(`${API_BASE}/ta`, {
        method: 'POST',
        headers: {
            ...API_HEADERS,
            'Content-Type': 'application/octet-stream',
        },
        body: Buffer.concat([Buffer.from([1]), clientPub]),
        signal: AbortSignal.timeout(10000),
    });
    if (!taRes.ok) return null;

    const taBuf = Buffer.from(await taRes.arrayBuffer());
    if (taBuf.length < 82 || taBuf[0] !== 1) return null;

    const salt = taBuf.subarray(1, 17);
    const serverPub = taBuf.subarray(17);
    const sharedSecret = ecdh.computeSecret(serverPub);

    const derived = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, HKDF_INFO, 64));
    const reqKey = derived.subarray(0, 32);
    const resKey = derived.subarray(32, 64);

    const packed = await packPayload(Number(srv.code), isTv, id, season, episode);
    const reqIv = crypto.randomBytes(12);
    const reqAad = Buffer.concat([REQ_AAD_PREFIX, salt]);
    const cipher = crypto.createCipheriv('aes-256-gcm', reqKey, reqIv);
    cipher.setAAD(reqAad);
    const reqEnc = Buffer.concat([cipher.update(packed), cipher.final(), cipher.getAuthTag()]);

    const tRes = await fetch(`${API_BASE}/t`, {
        method: 'POST',
        headers: {
            ...API_HEADERS,
            'Content-Type': 'application/octet-stream',
        },
        body: Buffer.concat([Buffer.from([1]), salt, reqIv, reqEnc]),
        signal: AbortSignal.timeout(12000),
    });
    if (!tRes.ok) return null;

    const tB64 = (await tRes.text()).trim();
    const z = Buffer.from(tB64, 'base64');
    if (z.length < 29 || z[0] !== 1) return null;

    const resIv = z.subarray(1, 13);
    const resCipher = z.subarray(13, z.length - 16);
    const resTag = z.subarray(z.length - 16);
    const resAad = Buffer.concat([RES_AAD_PREFIX, salt]);

    const decipher = crypto.createDecipheriv('aes-256-gcm', resKey, resIv);
    decipher.setAAD(resAad);
    decipher.setAuthTag(resTag);
    const json = JSON.parse(Buffer.concat([decipher.update(resCipher), decipher.final()]).toString('utf8'));

    const streamUrl = json?.url;
    if (!streamUrl || typeof streamUrl !== 'string') return null;

    let parsed;
    try {
        parsed = new URL(streamUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;

    const type = /\.mpd(\?|$)/i.test(streamUrl)
        ? 'dash'
        : /\.mp4(\?|$)/i.test(streamUrl)
            ? 'mp4'
            : 'hls';

    const labelParts = [srv.name || `Server ${srv.code}`];
    if (srv.description) labelParts.push(`(${srv.description})`);

    return {
        url: parsed.href,
        server: `Watchly - ${labelParts.join(' ')}`,
        quality: srv['4k'] ? '4K' : 'Auto',
        type,
        headers: PLAYBACK_HEADERS,
        skipProxy: false,
    };
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0 || numId > 0xffffffff) return null;

    const isTv = s != null && e != null;
    const season = isTv ? (Number(s) || 1) : 0;
    const episode = isTv ? (Number(e) || 1) : 0;

    try {
        const srvRes = await fetch(`${API_BASE}/servers`, {
            headers: API_HEADERS,
            signal: AbortSignal.timeout(8000),
        });
        if (!srvRes.ok) return null;

        const servers = await srvRes.json().catch(() => null);
        if (!Array.isArray(servers) || !servers.length) return null;

        const enabled = servers
            .filter(srv =>
                srv &&
                srv.status === 'enabled' &&
                Number.isInteger(srv.code) &&
                srv.code >= 0 &&
                srv.code <= 7 &&
                srv.id !== 'febbox'
            )
            .sort((a, b) => serverPriority(b) - serverPriority(a));

        if (!enabled.length) return null;

        const settled = await Promise.allSettled(
            enabled.map(srv => resolveServer(srv, numId, isTv, season, episode))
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

export async function proxyStream({ url, res, headers, proxyUtils: { fetchUpstream, rewriteM3u8 } }) {
    try {
        const reqHeaders = headers || PLAYBACK_HEADERS;
        const upstream = await fetchUpstream(url, 0, reqHeaders);
        if (!upstream) return res.end();

        const ct = (upstream.headers?.['content-type'] || '').toLowerCase();
        const enc = (upstream.headers?.['x-playlist-encryption'] || '').toLowerCase();
        const fmt = (upstream.headers?.['x-playlist-format'] || '').toLowerCase();
        const isPlaylist =
            enc === 'aes-256-gcm-v1' ||
            fmt === 'hls' ||
            ct.includes('mpegurl') ||
            ct.includes('m3u8') ||
            /\.m3u8?(\?|$)/i.test(url);

        if (isPlaylist) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            let body = Buffer.concat(chunks).toString('utf8');

            if (enc === 'aes-256-gcm-v1' || !body.trimStart().startsWith('#EXTM3U')) {
                try {
                    const decrypted = decryptPlaylist(body);
                    if (decrypted.trimStart().startsWith('#EXTM3U')) {
                        body = decrypted;
                    }
                } catch { }
            }

            if (body.trimStart().startsWith('#EXTM3U')) {
                res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
                res.setHeader('Access-Control-Allow-Origin', '*');
                return res.end(rewriteM3u8(body, url, '&wt=1'));
            }

            res.setHeader('Content-Type', ct || 'application/octet-stream');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.end(Buffer.from(body, 'utf8'));
        }

        res.setHeader('Content-Type', ct || 'application/octet-stream');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        upstream.pipe(res);
    } catch {
        if (!res.headersSent) {
            res.statusCode = 502;
            res.end();
        }
    }
}