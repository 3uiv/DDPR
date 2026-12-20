import crypto from 'node:crypto';
import { USER_AGENT } from '../utils/helpers.js';

const BACKEND_BASE = 'https://starkio.cyou';

const FALLBACK_SCHEME = {
    v: 1,
    salt: 'c1n3t4r-0bf5c4t10n-s4lt-v1-2024-09',
    xk: 'c1n3t4r-0uter-xk-v1',
    transform: 'none',
    mode: 'on',
};

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: `${BACKEND_BASE}/`,
    Origin: BACKEND_BASE,
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BACKEND_BASE}/`,
    Origin: BACKEND_BASE,
};

const ACTIVE_SERVERS = [
    { name: 'Hemlic [Multi]', responseType: 'vidly' },
    { name: 'Siddle', responseType: 'vidly' },
    { name: 'Tyler', responseType: 'vidlink' },
    { name: 'Cipher [Multi]', responseType: 'cipher' },
    { name: 'Eternal', responseType: 'xpass' },
    { name: 'Posiden', responseType: 'qualities', quality: '1080p' },
    { name: 'Helix', responseType: 'sources', quality: '1080p' },
    { name: 'Rimora', responseType: 'vidnest', quality: '1080p' },
];

let wasmExports = null;
let schemeCache = null;
let schemeAt = 0;

async function getScheme(force = false) {
    if (!force && schemeCache && Date.now() - schemeAt < 120000) {
        return schemeCache;
    }
    try {
        const res = await fetch(`${BACKEND_BASE}/api/scheme`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
            const data = await res.json();
            if (data && typeof data.v === 'number') {
                schemeCache = data;
                schemeAt = Date.now();
                return schemeCache;
            }
        }
    } catch { }
    schemeCache = FALLBACK_SCHEME;
    schemeAt = Date.now();
    return schemeCache;
}

async function loadWasm() {
    if (wasmExports) return wasmExports;
    const res = await fetch(`${BACKEND_BASE}/decrypt.wasm`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Failed to load decrypt.wasm: ${res.status}`);
    const bytes = await res.arrayBuffer();
    const env = { abort: () => { } };
    const { instance } = await WebAssembly.instantiate(bytes, { env });
    wasmExports = instance.exports;
    return wasmExports;
}

function deriveKey(pub, sch) {
    const basis = (sch.v >= 2) ? `${pub}|${sch.v}|${sch.salt}` : `${pub}${sch.salt}`;
    return new Uint8Array(crypto.createHash('sha256').update(basis, 'utf8').digest());
}

function untransform(out, pub, sch) {
    if (sch.transform === 'reverse') {
        return out.slice().reverse();
    }
    if (sch.transform === 'xor2') {
        const basis = `${sch.xk}|${sch.v}|${pub}`;
        const k2 = new Uint8Array(crypto.createHash('sha256').update(basis, 'utf8').digest());
        const copy = new Uint8Array(out);
        for (let i = 0; i < copy.length; i++) {
            copy[i] ^= k2[i % 32];
        }
        return copy;
    }
    return out;
}

async function decWith(raw, pub, sch) {
    const [key, exports] = await Promise.all([
        deriveKey(pub, sch),
        loadWasm(),
    ]);

    const { memory, allocBuffer, freeBuffer, normalizeBuffer } = exports;
    const binary = Buffer.from(raw.enc, 'base64');
    const encBytes = new Uint8Array(binary);

    const encPtr = allocBuffer(encBytes.length);
    const keyPtr = allocBuffer(32);
    const outPtr = allocBuffer(encBytes.length);

    try {
        let view = new Uint8Array(memory.buffer);
        view.set(encBytes, encPtr);
        view.set(key, keyPtr);

        const len = normalizeBuffer(encPtr, encBytes.length, keyPtr, outPtr);
        view = new Uint8Array(memory.buffer);
        const out = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            out[i] = view[outPtr + i];
        }

        const untransformed = untransform(out, pub, sch);
        return JSON.parse(new TextDecoder().decode(untransformed));
    } finally {
        freeBuffer(encPtr);
        freeBuffer(keyPtr);
        freeBuffer(outPtr);
    }
}

async function decryptResponse(raw, pub) {
    if (!raw || !raw.enc) return raw;
    try {
        const sch = await getScheme();
        if (sch.mode === 'kill') return null;
        try {
            return await decWith(raw, pub, sch);
        } catch {
            const fresh = await getScheme(true);
            if (fresh && fresh.mode !== 'kill' && fresh.v !== sch.v) {
                return await decWith(raw, pub, fresh);
            }
            return null;
        }
    } catch {
        return null;
    }
}

function parseStreamData(data, srv) {
    if (!data) return [];
    const type = srv.responseType || 'stream';
    const serverName = srv.name || 'Default';
    const urls = [];

    const add = (url, quality = 'Auto', isPrimary = false) => {
        if (!url || typeof url !== 'string' || !url.startsWith('http')) return;
        const cleanUrl = url.replace(/#\.mp4$/i, '');
        let qStr = String(quality || 'Auto').trim();
        if (/^\d+$/.test(qStr)) qStr = `${qStr}p`;

        urls.push({
            url: cleanUrl,
            server: `TaroFlix - ${serverName}`,
            quality: qStr,
            type: cleanUrl.includes('.m3u8') || cleanUrl.includes('workers.dev') ? 'hls' : (cleanUrl.includes('.mpd') ? 'dash' : 'mp4'),
            headers: PLAYBACK_HEADERS,
            isPrimary,
        });
    };

    if (type === 'vidly' && Array.isArray(data.streams)) {
        for (const s of data.streams) {
            if (s?.url) {
                add(s.url, s.quality || s.label || 'Auto', true);
            }
        }
    } else if (type === 'vidlink') {
        if (typeof data.combinedPlaylistUrl === 'string' && data.combinedPlaylistUrl) {
            add(data.combinedPlaylistUrl, 'Auto', true);
        }
        if (data.stream?.playlist) {
            add(data.stream.playlist, 'Auto', false);
        }
    } else if (type === 'cipher') {
        const bigbang = (data.servers || []).find(s => s && s.name === 'BigBang');
        add(bigbang?.url || data.url);
    } else if (type === 'xpass' && Array.isArray(data.sources)) {
        const sel = data.sources.find(s => s.server === data.selectedServer || s.label === data.selectedServer) || data.sources[0];
        add(sel?.file);
    } else if (type === 'qualities' && Array.isArray(data.qualities)) {
        for (const q of data.qualities) {
            add(q.url, q.quality);
        }
    } else if (type === 'sources' && Array.isArray(data.sources)) {
        for (const s of data.sources) {
            add(s.url, s.name || (s.resolution ? `${s.resolution}p` : 'Auto'));
        }
    } else if (type === 'lordflix') {
        if (typeof data.playlist === 'string') add(data.playlist);
        else if (Array.isArray(data.stream) && data.stream.length) {
            const prim = data.stream.find(s => s.id === 'primary') || data.stream[0];
            add(prim?.playlist);
        }
    } else if (type === 'vidnest') {
        const vd = data.data;
        if (vd?.url) add(vd.url);
        else if (Array.isArray(vd?.streams)) {
            for (const s of vd.streams) {
                add(s.url, s.resolution || s.language || 'Auto');
            }
        }
    } else {
        const fallback = data.url || data.stream || data.streamUrl;
        if (fallback) add(fallback);
    }

    return urls;
}

function scoreStream(item) {
    let score = 0;
    if (item.url?.includes('workers.dev')) score += 50000;
    if (item.url?.includes('/v1.')) score += 30000;
    if (item.isPrimary) score += 20000;
    if (item.server?.includes('Hemlic') || item.server?.includes('Siddle')) score += 15000;
    if (item.server?.includes('Tyler')) score += 10000;
    if (item.type === 'hls') score += 1000;
    return score;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const queryType = isTv ? `series&season=${s}&episode=${e}` : 'movie';
    const referer = isTv
        ? `${BACKEND_BASE}/api/cinero/series/${id}/${s}/${e}`
        : `${BACKEND_BASE}/api/cinero/movie/${id}`;

    const requestHeaders = {
        ...HEADERS,
        Referer: referer,
    };

    const candidateBatch = ACTIVE_SERVERS.slice(0, 5);

    const settled = await Promise.allSettled(
        candidateBatch.map(async srv => {
            const apiUrl = `${BACKEND_BASE}/api/proxy?server=${encodeURIComponent(srv.name)}&tmdb=${id}&type=${queryType}`;
            const res = await fetch(apiUrl, {
                headers: requestHeaders,
                signal: AbortSignal.timeout(10000),
            });
            if (!res.ok) return null;
            const raw = await res.json().catch(() => null);
            if (!raw) return null;
            const decrypted = await decryptResponse(raw, String(id));
            return parseStreamData(decrypted, srv);
        })
    );

    const allUrls = [];
    const seen = new Set();

    for (const res of settled) {
        if (res.status !== 'fulfilled' || !Array.isArray(res.value)) continue;
        for (const item of res.value) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            allUrls.push(item);
        }
    }

    if (!allUrls.length) return null;

    allUrls.sort((a, b) => scoreStream(b) - scoreStream(a));

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}