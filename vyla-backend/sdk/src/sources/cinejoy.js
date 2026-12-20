import crypto from 'node:crypto';
import { formatStreamResult, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const CINEJOY_ORIGIN = 'https://cinejoy.pk';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const DEFAULT_CONFIG = {
    apiBases: ['https://api.wing.st', 'https://api2.wing.st'],
    wasmPath: '/crush.wasm',
    aadDomain: 'lumen-gate-v2',
    aadHeaderBytes: [0, 2],
    moviePath: 'movie',
    seriesPath: 'series',
};

const ALLOWED_SERVERS = ['light', 'nebula', 'sirius', 'rigel', 'polaris'];
const DEFAULT_SERVERS = [
    { name: 'Light', '4k': true },
    { name: 'Nebula', '4k': false },
    { name: 'Sirius', '4k': true },
    { name: 'Rigel', '4k': false },
    { name: 'Polaris', '4k': false },
];

const K = 32;
const W0 = 1;
const L0 = 65;
const SEAL_HEADER_LEN = K + W0 + L0;
const RAND_LEN = 44;
const IV_LEN = 12;
const TAG_LEN = 16;
const WASM_TTL_MS = 30 * 60 * 1000;
const SYNC_COOLDOWN_MS = 5 * 60 * 1000;

const BASE_HEADERS = {
    Accept: '*/*',
    Origin: CINEJOY_ORIGIN,
    Referer: `${CINEJOY_ORIGIN}/`,
    'User-Agent': UA,
};

let activeConfig = {
    ...DEFAULT_CONFIG,
    apiBases: [...DEFAULT_CONFIG.apiBases],
    aadHeaderBytes: [...DEFAULT_CONFIG.aadHeaderBytes],
};

let cachedWasm = null;
let wasmLoadPromise = null;
let lastSyncAt = 0;

function normalizeBase(url) {
    return String(url || '').replace(/\/+$/, '');
}

function extractAllStringsFromChunk(src) {
    const results = [];
    const arrRegex = /function\s+([A-Za-z_$][\w$]*)\(\)\{const\s+[A-Za-z_$][\w$]*=\[("(?:\\.|[^"\\])*"(?:,"(?:\\.|[^"\\])*")*)\];return\s+\1=function\(\)\{return\s+[A-Za-z_$][\w$]*\},\1\(\)\}/g;

    for (const arrMatch of src.matchAll(arrRegex)) {
        const arrName = arrMatch[1];
        const arrFnCode = arrMatch[0];

        const shufRegex = new RegExp(`\\(function\\([^)]+\\)\\{[\\s\\S]{100,1200}?\\}\\)\\(${arrName},[^;)]+\\);`);
        const shufMatch = src.match(shufRegex);
        if (!shufMatch) continue;

        const decNameMatch = shufMatch[0].match(/=([A-Za-z_$][\w$]*),[A-Za-z_$][\w$]*=\1/);
        if (!decNameMatch) continue;
        const decName = decNameMatch[1];

        const decRegex = new RegExp(`function\\s+${decName}\\([^)]+\\)\\{[\\s\\S]{200,1400}?return\\s+[^}]+\\}`);
        const decMatch = src.match(decRegex);
        if (!decMatch) continue;

        try {
            const decFn = new Function(`${arrFnCode}\n${decMatch[0]}\n${shufMatch[0]}\nreturn ${decName};`)();
            for (const call of src.matchAll(/\b[A-Za-z_$][\w$]*\((\d+),"([^"]+)"\)/g)) {
                try {
                    const val = decFn(Number(call[1]), call[2]);
                    if (typeof val === 'string' && /^[\x20-\x7e]{3,100}$/.test(val)) {
                        results.push(val);
                    }
                } catch { }
            }
        } catch { }
    }
    return [...new Set(results)];
}

async function syncFromCinejoySite(timeoutMs = 6000) {
    const htmlRes = await fetch(CINEJOY_ORIGIN, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!htmlRes.ok) throw new Error(`cinejoy.pk HTTP ${htmlRes.status}`);
    const html = await htmlRes.text();

    const appMatch = html.match(/\/_app\/immutable\/entry\/app\.[A-Za-z0-9_-]+\.js/);
    if (!appMatch) throw new Error('Could not locate SvelteKit app entry');

    const appRes = await fetch(`${CINEJOY_ORIGIN}${appMatch[0]}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!appRes.ok) throw new Error(`app entry HTTP ${appRes.status}`);
    const appJs = await appRes.text();

    const chunkPaths = [...new Set([...appJs.matchAll(/\.\.\/(chunks\/[A-Za-z0-9_-]+\.js)/g)].map(m => m[1]))];
    let gateChunk = null;

    for (let i = 0; i < chunkPaths.length && !gateChunk; i += 15) {
        const batch = chunkPaths.slice(i, i + 15);
        await Promise.all(
            batch.map(async relPath => {
                if (gateChunk) return;
                try {
                    const r = await fetch(`${CINEJOY_ORIGIN}/_app/immutable/${relPath}`, {
                        headers: { 'User-Agent': UA },
                        signal: AbortSignal.timeout(timeoutMs),
                    });
                    if (!r.ok) return;
                    const text = await r.text();
                    if (text.includes('WebAssembly') && text.includes('responseKey')) {
                        gateChunk = text;
                    }
                } catch { }
            })
        );
    }

    if (!gateChunk) {
        throw new Error('Could not locate WebAssembly gate chunk');
    }

    const decodedStrings = extractAllStringsFromChunk(gateChunk);
    const discoveredApi = decodedStrings.find(s => /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(s) && s.includes('wing'));
    const discoveredWasm = decodedStrings.find(s => /^\/[a-z0-9_.-]+\.wasm$/i.test(s));
    const discoveredDomain = decodedStrings.find(s => /^lumen-gate-v\d+/i.test(s));

    const nextBases = [];
    if (discoveredApi) nextBases.push(normalizeBase(discoveredApi));
    for (const b of DEFAULT_CONFIG.apiBases) {
        if (!nextBases.includes(b)) nextBases.push(b);
    }

    activeConfig = {
        ...activeConfig,
        apiBases: nextBases,
        wasmPath: discoveredWasm || activeConfig.wasmPath,
        aadDomain: discoveredDomain || activeConfig.aadDomain,
    };
    lastSyncAt = Date.now();
}

async function fetchAndInstantiateWasm(apiBase, forceReload, timeoutMs = 4000) {
    const url = `${normalizeBase(apiBase)}${activeConfig.wasmPath}`;
    const res = await fetch(url, {
        headers: BASE_HEADERS,
        cache: forceReload ? 'reload' : 'default',
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
        const err = new Error(`crush.wasm HTTP ${res.status}`);
        err.httpStatus = res.status;
        throw err;
    }
    const buf = await res.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(buf, {});
    const exports = instance?.exports;
    if (
        !(exports?.memory instanceof WebAssembly.Memory) ||
        typeof exports?.alloc !== 'function' ||
        typeof exports?.dealloc !== 'function' ||
        typeof exports?.seal_request !== 'function'
    ) {
        throw new Error('Invalid crush.wasm ABI');
    }
    return { exports, apiBase: normalizeBase(apiBase), loadedAt: Date.now() };
}

async function getCinejoyWasm({ forceReload = false, timeoutMs = 4000 } = {}) {
    if (!forceReload && cachedWasm && Date.now() - cachedWasm.loadedAt < WASM_TTL_MS) {
        return cachedWasm;
    }
    if (!forceReload && wasmLoadPromise) {
        return wasmLoadPromise;
    }

    wasmLoadPromise = (async () => {
        let lastErr;
        for (const base of activeConfig.apiBases) {
            try {
                const loaded = await fetchAndInstantiateWasm(base, forceReload, timeoutMs);
                cachedWasm = loaded;
                return loaded;
            } catch (err) {
                lastErr = err;
            }
        }

        if (Date.now() - lastSyncAt > SYNC_COOLDOWN_MS) {
            try {
                await syncFromCinejoySite(timeoutMs);
                for (const base of activeConfig.apiBases) {
                    try {
                        const loaded = await fetchAndInstantiateWasm(base, true, timeoutMs);
                        cachedWasm = loaded;
                        return loaded;
                    } catch (err) {
                        lastErr = err;
                    }
                }
            } catch (syncErr) {
                lastErr = syncErr;
            }
        }

        throw lastErr || new Error('Failed to load crush.wasm');
    })();

    try {
        return await wasmLoadPromise;
    } finally {
        wasmLoadPromise = null;
    }
}

function sealRequest(wasmExports, path, payloadObj) {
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
        throw new Error('crush.wasm memory allocation failed');
    }

    try {
        let mem = new Uint8Array(wasmExports.memory.buffer);
        mem.set(jsonBytes, pJson);
        mem.set(randBytes, pRand);
        const outLen = wasmExports.seal_request(pJson, jsonBytes.length, pRand, randBytes.length, pOut, outCap);
        if (outLen <= SEAL_HEADER_LEN || outLen > outCap) {
            throw new Error(`crush.wasm seal_request failed (${outLen})`);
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

function decryptResponse(rawBuf, sealed) {
    if (rawBuf.length < IV_LEN + TAG_LEN) {
        throw new Error('Protection response is malformed');
    }
    const domainBuf = Buffer.from(activeConfig.aadDomain, 'utf8');
    const aad = Buffer.concat([
        domainBuf,
        Buffer.from([activeConfig.aadHeaderBytes[0], activeConfig.aadHeaderBytes[1], sealed.keyId]),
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

async function queryCinejoyGate(serverName, mediaType, payload, { timeoutMs = 8000 } = {}) {
    const endpointType = mediaType === 'series' ? activeConfig.seriesPath : activeConfig.moviePath;
    const path = `/${String(serverName).toLowerCase()}/${endpointType}`;

    const attempt = async forceReload => {
        const wasm = await getCinejoyWasm({ forceReload, timeoutMs });
        const sealed = sealRequest(wasm.exports, path, payload);

        const res = await fetch(`${wasm.apiBase}/g`, {
            method: 'POST',
            headers: {
                ...BASE_HEADERS,
                'Content-Type': 'text/plain;charset=UTF-8',
            },
            body: sealed.body,
            signal: AbortSignal.timeout(timeoutMs),
        });

        if (!res.ok) {
            const err = new Error(`wing.st/g HTTP ${res.status}`);
            err.httpStatus = res.status;
            throw err;
        }

        const rawBuf = Buffer.from(await res.arrayBuffer());
        return decryptResponse(rawBuf, sealed);
    };

    try {
        return await attempt(false);
    } catch (err) {
        const isStaleKey =
            err?.httpStatus === 400 ||
            err?.httpStatus === 403 ||
            err?.httpStatus === 404 ||
            err?.httpStatus === 422 ||
            /authenticate data/i.test(err?.message || '');

        if (!isStaleKey) throw err;
        cachedWasm = null;
        return await attempt(true);
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const mediaType = isTv ? 'series' : 'movie';
    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey);

    let servers = DEFAULT_SERVERS;
    try {
        const serversRes = await fetch(`${activeConfig.apiBases[0]}/servers`, {
            headers: BASE_HEADERS,
            signal: AbortSignal.timeout(3000),
        });
        if (serversRes.ok) {
            const data = await serversRes.json();
            if (Array.isArray(data?.servers)) {
                const filtered = data.servers.filter(srv =>
                    ALLOWED_SERVERS.includes(String(srv.name || '').toLowerCase())
                );
                if (filtered.length > 0) servers = filtered;
            }
        }
    } catch { }

    const payload = {
        title: meta?.title || 'Media',
        year: meta?.year ? String(meta.year) : '',
        imdb: meta?.imdbId || '',
        tmdb: String(id),
        ...(isTv ? { season: String(s), episode: String(e) } : {}),
    };

    const responses = await Promise.allSettled(
        servers.map(async srv => {
            const rawServerName = srv.name || 'Server';
            const displayServerName = rawServerName.charAt(0).toUpperCase() + rawServerName.slice(1);
            const decrypted = await queryCinejoyGate(rawServerName, mediaType, payload, { timeoutMs: 10000 });
            const streamItems = decrypted?.data?.stream;
            return { srv, displayServerName, streamItems };
        })
    );

    const allUrls = [];
    const seen = new Set();

    for (const res of responses) {
        if (res.status !== 'fulfilled' || !Array.isArray(res.value?.streamItems)) continue;
        const { srv, displayServerName, streamItems } = res.value;

        for (const item of streamItems) {
            const streamUrl = item?.playlist;
            if (!streamUrl || typeof streamUrl !== 'string' || !streamUrl.startsWith('http') || seen.has(streamUrl)) {
                continue;
            }
            seen.add(streamUrl);

            allUrls.push({
                url: streamUrl,
                server: `Cinejoy - ${displayServerName}`,
                quality: item.quality || (srv['4k'] ? '4K' : 'Auto'),
                type: streamUrl.includes('.mpd') ? 'dash' : 'hls',
                headers: BASE_HEADERS,
            });
        }
    }

    if (!allUrls.length) return null;

    return formatStreamResult(allUrls);
}