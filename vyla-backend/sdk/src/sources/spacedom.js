import crypto from 'node:crypto';
import { formatStreamResult, getTmdbMetadata, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const SITE_ORIGIN = 'https://spacedom.live';
const API_BASE = 'https://api.spacedom.fun';
const SERVERS = ['spacedom', 'finch', 'skua', 'swift'];

const K = 32;
const W0 = 1;
const L0 = 65;
const SEAL_HEADER_LEN = K + W0 + L0;
const RAND_LEN = 44;
const IV_LEN = 12;
const TAG_LEN = 16;
const WASM_TTL_MS = 30 * 60 * 1000;

const API_HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    Origin: SITE_ORIGIN,
};

const DEFAULT_PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Origin: SITE_ORIGIN,
    Referer: `${SITE_ORIGIN}/`,
};

const wasmCache = new Map();
const wasmPromises = new Map();

async function getWasmExports(wasmUrl, headers) {
    const cached = wasmCache.get(wasmUrl);
    if (cached && Date.now() - cached.loadedAt < WASM_TTL_MS) {
        return cached.exports;
    }
    if (wasmPromises.has(wasmUrl)) {
        return wasmPromises.get(wasmUrl);
    }

    const promise = (async () => {
        const res = await fetch(wasmUrl, {
            headers,
            signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) throw new Error(`WASM HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        const { instance } = await WebAssembly.instantiate(buf, {});
        const exports = instance?.exports;
        if (
            !(exports?.memory instanceof WebAssembly.Memory) ||
            typeof exports?.alloc !== 'function' ||
            typeof exports?.dealloc !== 'function' ||
            typeof exports?.seal_request !== 'function'
        ) {
            throw new Error('Invalid WASM ABI');
        }
        wasmCache.set(wasmUrl, { exports, loadedAt: Date.now() });
        return exports;
    })();

    wasmPromises.set(wasmUrl, promise);
    try {
        return await promise;
    } finally {
        wasmPromises.delete(wasmUrl);
    }
}

function sealLumenRequest(wasmExports, path, payloadObj) {
    const jsonBytes = new TextEncoder().encode(JSON.stringify({ path, payload: payloadObj ?? null }));
    const randBytes = crypto.randomBytes(RAND_LEN);
    const outCap = jsonBytes.length + 512;

    const pJson = wasmExports.alloc(jsonBytes.length);
    const pRand = wasmExports.alloc(randBytes.length);
    const pOut = wasmExports.alloc(outCap);

    if (!pJson || !pRand || !pOut) {
        if (pJson) wasmExports.dealloc(pJson, jsonBytes.length);
        if (pRand) wasmExports.dealloc(pRand, randBytes.length);
        if (pOut) wasmExports.dealloc(pOut, outCap);
        throw new Error('WASM alloc failed');
    }

    try {
        let mem = new Uint8Array(wasmExports.memory.buffer);
        mem.set(jsonBytes, pJson);
        mem.set(randBytes, pRand);
        const outLen = wasmExports.seal_request(pJson, jsonBytes.length, pRand, randBytes.length, pOut, outCap);
        if (outLen <= SEAL_HEADER_LEN || outLen > outCap) {
            throw new Error(`seal_request failed (${outLen})`);
        }
        mem = new Uint8Array(wasmExports.memory.buffer);
        const out = mem.slice(pOut, pOut + outLen);
        return {
            responseKey: Buffer.from(out.subarray(0, K)),
            keyId: out[K],
            ephemeralPublic: Buffer.from(out.subarray(K + W0, SEAL_HEADER_LEN)),
            body: Buffer.from(out.subarray(SEAL_HEADER_LEN)),
        };
    } finally {
        wasmExports.dealloc(pJson, jsonBytes.length);
        wasmExports.dealloc(pRand, randBytes.length);
        wasmExports.dealloc(pOut, outCap);
    }
}

function decryptLumenResponse(rawBuf, sealed, gate) {
    if (rawBuf.length < IV_LEN + TAG_LEN) {
        throw new Error('Malformed response');
    }
    const aad = Buffer.concat([
        Buffer.from(gate, 'utf8'),
        Buffer.from([0, 2, sealed.keyId]),
        sealed.ephemeralPublic,
    ]);

    const iv = rawBuf.subarray(0, IV_LEN);
    const tag = rawBuf.subarray(rawBuf.length - TAG_LEN);
    const ciphertext = rawBuf.subarray(IV_LEN, rawBuf.length - TAG_LEN);

    const decipher = crypto.createDecipheriv('aes-256-gcm', sealed.responseKey, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
}

async function resolveClientGate(data, serverLabel) {
    const cr = data?.clientResolve;
    if (!cr?.wasmUrl || !cr?.endpoint || !cr?.payload || !Array.isArray(cr.servers) || !cr.servers.length) {
        return [];
    }

    let parsedPayload;
    try {
        parsedPayload = typeof cr.payload === 'string' ? JSON.parse(cr.payload) : cr.payload;
    } catch {
        return [];
    }

    const gate = cr.gate || 'lumen-gate-v2';
    const pbHeaders = data.playbackHeaders && typeof data.playbackHeaders === 'object'
        ? { 'User-Agent': USER_AGENT, ...data.playbackHeaders }
        : DEFAULT_PLAYBACK_HEADERS;

    const gateHeaders = {
        Accept: '*/*',
        'User-Agent': USER_AGENT,
        ...(data.playbackHeaders || { Origin: 'https://cinejoy.pk', Referer: 'https://cinejoy.pk/' }),
    };

    let exports;
    try {
        exports = await getWasmExports(cr.wasmUrl, gateHeaders);
    } catch {
        return [];
    }

    const out = [];
    const results = await Promise.allSettled(
        cr.servers.map(async subServer => {
            const path = String(parsedPayload.path || '').replace('{server}', String(subServer).toLowerCase());
            const sealed = sealLumenRequest(exports, path, parsedPayload.payload);
            const res = await fetch(cr.endpoint, {
                method: 'POST',
                headers: {
                    ...gateHeaders,
                    'Content-Type': 'text/plain;charset=UTF-8',
                },
                body: sealed.body,
                signal: AbortSignal.timeout(10000),
            });
            if (!res.ok) return [];
            const rawBuf = Buffer.from(await res.arrayBuffer());
            const dec = decryptLumenResponse(rawBuf, sealed, gate);
            const streamItems = Array.isArray(dec?.data?.stream) ? dec.data.stream : [];
            return streamItems.map(item => ({ subServer, item }));
        })
    );

    for (const r of results) {
        if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
        for (const { subServer, item } of r.value) {
            const streamUrl = item?.playlist || item?.url;
            if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http')) continue;
            out.push({
                url: streamUrl,
                server: `Spacedom - ${serverLabel} (${subServer})`,
                quality: item.quality || 'Auto',
                type: streamUrl.includes('.mpd') ? 'dash' : (streamUrl.includes('.mp4') ? 'mp4' : 'hls'),
                headers: pbHeaders,
            });
        }
    }

    return out;
}

function resolveUrl(rawUrl, base) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    if (rawUrl.startsWith('http')) return rawUrl;
    return `${String(base || API_BASE).replace(/\/+$/, '')}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey).catch(() => null);
    const imdbId = meta?.imdbId || (apiKey ? await resolveImdbId(id, isTv, apiKey).catch(() => '') : '');

    const params = new URLSearchParams();
    if (isTv) {
        params.set('season', String(s));
        params.set('episode', String(e));
    }
    if (meta?.title) params.set('title', meta.title);
    if (meta?.year) params.set('year', String(meta.year));
    if (imdbId) params.set('imdbId', imdbId);
    params.set('originalLanguage', meta?.originalLanguage || 'en');

    const pathSuffix = isTv ? `/tv/${encodeURIComponent(id)}` : `/movie/${encodeURIComponent(id)}`;
    const queryStr = params.toString();

    const responses = await Promise.allSettled(
        SERVERS.map(async srv => {
            const url = `${API_BASE}/api/direct/${srv}${pathSuffix}?${queryStr}`;
            const res = await fetch(url, {
                headers: API_HEADERS,
                signal: AbortSignal.timeout(12000),
            });
            if (!res.ok) return { srv, data: null };
            const data = await res.json().catch(() => null);
            return { srv, data };
        })
    );

    const allUrls = [];
    const seen = new Set();

    const addStream = (url, server, quality, type, headers) => {
        if (!url || !url.startsWith('http') || seen.has(url)) return;
        seen.add(url);
        allUrls.push({
            url,
            server,
            quality: quality || 'Auto',
            type: type || (url.includes('.mpd') ? 'dash' : (url.includes('.mp4') ? 'mp4' : 'hls')),
            headers: headers || DEFAULT_PLAYBACK_HEADERS,
        });
    };

    for (const r of responses) {
        if (r.status !== 'fulfilled' || !r.value?.data) continue;
        const { srv, data } = r.value;
        const serverLabel = srv.charAt(0).toUpperCase() + srv.slice(1);
        const pbHeaders = data.playbackHeaders && typeof data.playbackHeaders === 'object'
            ? { 'User-Agent': USER_AGENT, ...data.playbackHeaders }
            : DEFAULT_PLAYBACK_HEADERS;

        if (data.status === 'client' && data.clientResolve) {
            const clientStreams = await resolveClientGate(data, serverLabel);
            for (const st of clientStreams) {
                addStream(st.url, st.server, st.quality, st.type, st.headers);
            }
            continue;
        }

        if (data.status === 'ready') {
            const base = data.relayOrigin || API_BASE;
            const rawList = Array.isArray(data.sources) ? data.sources : [];
            for (const src of rawList) {
                const u = resolveUrl(src?.url || src?.playlist || src?.file, base);
                if (u) {
                    addStream(u, `Spacedom - ${serverLabel}`, src.quality || 'Auto', src.type || data.streamType, pbHeaders);
                }
            }
            const directPath = data.playlistPath || data.playlistUrl || data.streamUrl || data.url;
            if (directPath) {
                const u = resolveUrl(directPath, base);
                addStream(u, `Spacedom - ${serverLabel}`, data.quality || 'Auto', data.streamType, pbHeaders);
            }
        }
    }

    if (!allUrls.length) return null;

    return formatStreamResult(allUrls);
}