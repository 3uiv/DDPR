import crypto from 'node:crypto';
import vm from 'node:vm';
import { USER_AGENT } from '../utils/helpers.js';

const SITE_URL = 'https://meowtv.ru';
const BASE_URL = 'https://api.meowtv.ru';
const WASM_TTL_MS = 30 * 60 * 1000;

const HEADERS = {
    'User-Agent': USER_AGENT,
    Origin: SITE_URL,
    Referer: `${SITE_URL}/`,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
};

let cachedState = null;
let stateLoadedAt = 0;
let statePromise = null;

function evalObfuscatedModule(js) {
    const postAssigns = [];
    let code = js
        .replace(/export\s*\{([^}]+)\}\s*;?/g, (_, list) => {
            for (const item of list.split(',')) {
                const m = item.trim().match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
                if (m) postAssigns.push(`__exports[${JSON.stringify(m[2])}] = ${m[1]};`);
                else if (item.trim()) postAssigns.push(`__exports[${JSON.stringify(item.trim())}] = ${item.trim()};`);
            }
            return '';
        })
        .replace(/export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g, (_, decl, name) => {
            postAssigns.push(`__exports[${JSON.stringify(name)}] = ${name};`);
            return `${decl} ${name} =`;
        })
        .replace(/export\s+default\s+/g, '__exports.default = ');

    code += '\n' + postAssigns.join('\n');

    const __exports = {};
    const sandbox = {
        __exports,
        atob: str => Buffer.from(str, 'base64').toString('binary'),
        btoa: str => Buffer.from(str, 'binary').toString('base64'),
        location: {
            protocol: 'https:',
            host: 'meowtv.ru',
            hostname: 'meowtv.ru',
            origin: SITE_URL,
            href: `${SITE_URL}/`,
        },
        document: {
            domain: 'meowtv.ru',
        },
        navigator: {
            userAgent: USER_AGENT,
        },
        console: { log() { }, warn() { }, error() { }, info() { }, debug() { }, table() { }, trace() { } },
        setTimeout: () => 0,
        clearTimeout: () => { },
        setInterval: () => 0,
        clearInterval: () => { },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    vm.runInNewContext(code, sandbox, { timeout: 5000 });
    return __exports;
}

function parseServersFromChunk(js) {
    if (!js || !js.includes('/streams/ticket')) return null;

    const febboxMatch = js.match(/(\[\s*\{[^[\]]*\bid\s*:\s*["'][a-z0-9_-]+["'][^[\]]*\blabel\s*:\s*["'][^"']+["'][^[\]]*\}\s*\])\s*,\s*[A-Za-z_$][\w$]*\s*=\s*\{\s*id\s*:\s*["']febbox["']/);
    const candidates = febboxMatch
        ? [febboxMatch[1]]
        : [...js.matchAll(/\[\s*\{[^[\]]*\bid\s*:\s*["'][a-z0-9_-]+["'][^[\]]*\blabel\s*:\s*["'][^"']+["'][^[\]]*\}\s*\]/g)].map(m => m[0]);

    const settingsIds = new Set([
        'general', 'integrations', 'history', 'install', 'discord',
        'account', 'appearance', 'playback', 'subtitles', 'about',
        'profile', 'theme', 'data',
    ]);

    for (const rawArr of candidates) {
        if (/\bicon\s*:/.test(rawArr)) continue;
        const servers = [];
        const objRe = /\{([^{}]+)\}/g;
        let m;

        while ((m = objRe.exec(rawArr)) !== null) {
            const body = m[1];
            const idMatch = body.match(/\bid\s*:\s*["']([^"']+)["']/);
            const labelMatch = body.match(/\blabel\s*:\s*["']([^"']+)["']/);
            if (!idMatch?.[1] || !labelMatch?.[1]) continue;

            const id = idMatch[1];
            if (settingsIds.has(id)) {
                servers.length = 0;
                break;
            }
            const label = labelMatch[1];
            const movieOnly = /\bmovieOnly\s*:\s*(?:!0|true)\b/.test(body);
            const list = new RegExp(`s=${id}&list=1`).test(js);

            servers.push({
                id,
                label,
                ...(movieOnly ? { movieOnly: true } : {}),
                ...(list ? { list: true } : {}),
            });
        }

        if (servers.length) return servers;
    }

    return null;
}

async function fetchSiteText(url) {
    const res = await fetch(url, {
        headers: {
            'User-Agent': USER_AGENT,
            Referer: `${SITE_URL}/`,
            Accept: '*/*',
        },
        signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
}

function buildWasmWrapper(exports) {
    const memory = exports.memory;
    const refs = new Map();

    function readStr(ptr) {
        if (!ptr) return null;
        const end = ptr + new Uint32Array(memory.buffer)[(ptr - 4) >>> 2] >>> 1;
        const u16 = new Uint16Array(memory.buffer);
        let idx = ptr >>> 1;
        let out = '';
        while (end - idx > 1024) {
            out += String.fromCharCode(...u16.subarray(idx, idx += 1024));
        }
        return out + String.fromCharCode(...u16.subarray(idx, end));
    }

    function allocStr(str) {
        if (str == null) return 0;
        const len = str.length;
        const ptr = exports.__new(len << 1, 2) >>> 0;
        const u16 = new Uint16Array(memory.buffer);
        for (let i = 0; i < len; ++i) {
            u16[(ptr >>> 1) + i] = str.charCodeAt(i);
        }
        return ptr;
    }

    function pin(ptr) {
        if (ptr) {
            const count = refs.get(ptr);
            if (count) refs.set(ptr, count + 1);
            else refs.set(exports.__pin(ptr), 1);
        }
        return ptr;
    }

    function unpin(ptr) {
        if (ptr) {
            const count = refs.get(ptr);
            if (count === 1) {
                exports.__unpin(ptr);
                refs.delete(ptr);
            } else if (count) {
                refs.set(ptr, count - 1);
            }
        }
    }

    return {
        deobfuscate(nStr, dStr) {
            const o = pin(allocStr(nStr));
            const c = allocStr(dStr);
            try {
                return readStr(exports.deobfuscate(o, c) >>> 0);
            } finally {
                unpin(o);
            }
        },
    };
}

async function loadMeowState() {
    if (cachedState && Date.now() - stateLoadedAt < WASM_TTL_MS) {
        return cachedState;
    }
    if (statePromise) return statePromise;

    statePromise = (async () => {
        const html = await fetchSiteText(`${SITE_URL}/`);

        let sCorePath = html.match(/["'](\/assets\/s-core-[A-Za-z0-9_-]+\.js)["']/)?.[1] || null;
        let servers = null;

        const entryMatches = [...new Set(
            [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.js)["']/g)].map(m => m[1])
        )];
        const fetchedChunks = new Map();
        const candidateChunks = new Set();

        const inspectChunk = (path, text) => {
            fetchedChunks.set(path, text);
            if (!sCorePath) {
                const direct = text.match(/(?:assets\/|\.\/)(s-core-[A-Za-z0-9_-]+\.js)/);
                if (direct?.[1]) sCorePath = `/assets/${direct[1]}`;
            }
            if (!servers) {
                servers = parseServersFromChunk(text);
            }
            for (const cm of text.matchAll(/["'](?:\/?assets\/|\.\/)([A-Za-z0-9_-]+\.js)["']/g)) {
                const nextPath = `/assets/${cm[1]}`;
                if (!fetchedChunks.has(nextPath)) candidateChunks.add(nextPath);
            }
        };

        if (entryMatches.length) {
            const results = await Promise.allSettled(
                entryMatches.map(async p => ({ p, text: await fetchSiteText(`${SITE_URL}${p}`) }))
            );
            for (const r of results) {
                if (r.status === 'fulfilled') inspectChunk(r.value.p, r.value.text);
            }
        }

        while ((!sCorePath || !servers) && candidateChunks.size > 0) {
            const batch = [...candidateChunks].slice(0, 10);
            for (const p of batch) candidateChunks.delete(p);
            const batchRes = await Promise.allSettled(
                batch.map(async p => ({ p, text: await fetchSiteText(`${SITE_URL}${p}`) }))
            );
            for (const r of batchRes) {
                if (r.status === 'fulfilled') inspectChunk(r.value.p, r.value.text);
                if (sCorePath && servers) break;
            }
        }

        if (!sCorePath) throw new Error('s-core chunk not found');
        if (!servers?.length) throw new Error('servers list not found');

        const sCoreJs = fetchedChunks.get(sCorePath) || (await fetchSiteText(`${SITE_URL}${sCorePath}`));
        const sCoreDir = sCorePath.slice(0, sCorePath.lastIndexOf('/') + 1);

        const kFiles = [];
        for (let idx = 0; idx < 4; idx++) {
            const km = sCoreJs.match(new RegExp(`["']\\.\\/(s-k${idx}-[A-Za-z0-9_-]+\\.js)["']`));
            if (!km?.[1]) throw new Error(`s-k${idx} chunk not found`);
            kFiles.push(`${sCoreDir}${km[1]}`);
        }
        const pm = sCoreJs.match(/["']\.\/(s-p-[A-Za-z0-9_-]+\.js)["']/);
        if (!pm?.[1]) throw new Error('s-p chunk not found');
        const pFile = `${sCoreDir}${pm[1]}`;

        const [k0Js, k1Js, k2Js, k3Js, pJs] = await Promise.all([
            ...kFiles.map(f => fetchSiteText(`${SITE_URL}${f}`)),
            fetchSiteText(`${SITE_URL}${pFile}`),
        ]);

        const rawKey = new Uint8Array(32);
        let offset = 0;
        for (const kJs of [k0Js, k1Js, k2Js, k3Js]) {
            const mod = evalObfuscatedModule(kJs);
            const b64 = mod.p || Object.values(mod)[0];
            if (!b64) throw new Error('Missing key piece');
            const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
            rawKey.set(bytes, offset);
            offset += bytes.length;
        }

        const mask = crypto.createHash('sha256').update('objectobjectstringfunction', 'utf8').digest();
        const aesKey = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
            aesKey[i] = rawKey[i] ^ mask[i];
        }

        const pMod = evalObfuscatedModule(pJs);
        const cipherB64 = pMod.C;
        const ivB64 = pMod.V;
        if (!cipherB64 || !ivB64) throw new Error('Missing payload pieces');

        const cipherBytes = Uint8Array.from(Buffer.from(cipherB64, 'base64'));
        const ivBytes = Uint8Array.from(Buffer.from(ivB64, 'base64'));

        const subtle = crypto.webcrypto.subtle;
        const keyObj = await subtle.importKey('raw', aesKey, { name: 'AES-CTR' }, false, ['decrypt']);
        const wasmBuf = await subtle.decrypt({ name: 'AES-CTR', counter: ivBytes, length: 64 }, keyObj, cipherBytes);

        const wasmModule = await WebAssembly.compile(wasmBuf);
        const { exports } = await WebAssembly.instantiate(wasmModule, {
            env: Object.setPrototypeOf({
                abort() {
                    throw new Error('WASM abort');
                },
            }, Object.create(globalThis)),
        });
        const deobfuscator = buildWasmWrapper(exports);

        cachedState = { deobfuscator, servers };
        stateLoadedAt = Date.now();
        return cachedState;
    })().finally(() => {
        statePromise = null;
    });

    return statePromise;
}

function decryptMeow(data, deobfuscator) {
    if (!data) return null;
    if (data.url || Array.isArray(data.sources) || Array.isArray(data.streams) || data.stream) {
        return data;
    }
    if (!deobfuscator || typeof data.n !== 'string' || typeof data.d !== 'string') return null;

    try {
        const jsonStr = deobfuscator.deobfuscate(data.n, data.d);
        if (!jsonStr) return null;
        const parsed = JSON.parse(jsonStr);
        if (parsed?.url && typeof parsed.url === 'string' && parsed.url.includes('decoy.invalid')) {
            return null;
        }
        return parsed;
    } catch {
        cachedState = null;
        return null;
    }
}

async function fetchTicket() {
    try {
        const res = await fetch(`${BASE_URL}/streams/ticket`, {
            method: 'POST',
            headers: {
                ...HEADERS,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({}),
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        const json = await res.json();
        return typeof json?.ticket === 'string' ? json.ticket : null;
    } catch {
        return null;
    }
}

function extractUrls(result) {
    const urls = [];
    if (!result) return urls;
    if (typeof result === 'string' && /^https?:\/\//.test(result)) {
        urls.push({ url: result, quality: 'Auto', type: result.includes('.m3u8') ? 'hls' : 'mp4' });
    } else if (Array.isArray(result?.streams)) {
        for (const s of result.streams) {
            if (s?.url) {
                urls.push({
                    url: s.url,
                    quality: s.language || s.quality || 'Auto',
                    type: s.type || (s.url.includes('.m3u8') ? 'hls' : 'mp4'),
                    headers: s.headers,
                });
            }
        }
    } else if (result?.url && typeof result.url === 'string') {
        urls.push({
            url: result.url,
            quality: result.language || result.quality || 'Auto',
            type: result.type || (result.url.includes('.m3u8') ? 'hls' : 'mp4'),
            headers: result.headers,
        });
    } else if (Array.isArray(result?.sources)) {
        for (const s of result.sources) {
            if (s?.url) {
                urls.push({
                    url: s.url,
                    quality: s.language || s.quality || 'Auto',
                    type: s.type || (s.url.includes('.m3u8') ? 'hls' : 'mp4'),
                    headers: s.headers,
                });
            }
        }
    } else if (result?.stream) {
        const sUrl = typeof result.stream === 'string' ? result.stream : result.stream?.url;
        if (sUrl) {
            urls.push({
                url: sUrl,
                quality: result.stream?.quality || 'Auto',
                type: sUrl.includes('.m3u8') ? 'hls' : 'mp4',
                headers: result.stream?.headers,
            });
        }
    }
    return urls;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;

    const state = await loadMeowState().catch(() => null);
    if (!state?.deobfuscator || !state?.servers?.length) return null;

    const targetServers = isTv ? state.servers.filter(srv => !srv.movieOnly) : state.servers;

    const responses = await Promise.allSettled(
        targetServers.map(async server => {
            const ticket = await fetchTicket();
            if (!ticket) return null;

            const listParam = server.list ? '&list=1' : '';
            const url = isTv
                ? `${BASE_URL}/streams/tv/${id}/${s}/${e}?s=${encodeURIComponent(server.id)}${listParam}`
                : `${BASE_URL}/streams/movie/${id}?s=${encodeURIComponent(server.id)}${listParam}`;

            const res = await fetch(url, {
                headers: {
                    ...HEADERS,
                    'X-Stream-Ticket': ticket,
                },
                signal: AbortSignal.timeout(8000),
            });
            if (!res.ok) return null;
            const data = await res.json().catch(() => null);
            const decrypted = decryptMeow(data, state.deobfuscator);
            return { server, decrypted };
        })
    );

    const allUrls = [];
    const seen = new Set();

    for (const res of responses) {
        if (res.status !== 'fulfilled' || !res.value?.decrypted) continue;
        const { server, decrypted } = res.value;
        const found = extractUrls(decrypted);

        for (const item of found) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            allUrls.push({
                url: item.url,
                server: `MeowTV - ${server.label}`,
                quality: item.quality || 'Auto',
                type: item.type || (item.url.includes('.m3u8') ? 'hls' : 'mp4'),
                headers: {
                    Referer: `${SITE_URL}/`,
                    Origin: SITE_URL,
                    'User-Agent': USER_AGENT,
                    ...(item.headers && typeof item.headers === 'object' ? item.headers : {}),
                },
            });
        }
    }

    if (!allUrls.length) return null;

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}