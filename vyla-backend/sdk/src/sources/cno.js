import vm from 'node:vm';
import { fetchCloudflare, formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://cno.to';
const GATE_RE = /^[0-9a-z]{6,8}\.[\w-]{12}\.[\w-]{16}$/;
const S21_RE = /\/api\/s\/21\//;

let gateToken = '';
let gateExpires = 0;
let gatePromise = null;

function parseGateExpiry(token) {
    return parseInt(String(token).split('.')[0] || '', 36) || 0;
}

function getQualityWeight(quality) {
    const s = String(quality || '').toLowerCase();
    if (s.includes('2160') || s.includes('4k')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080') || s.includes('1920x1080')) return 1080;
    if (s.includes('720') || s.includes('1280x720')) return 720;
    if (s.includes('480') || s.includes('854x480')) return 480;
    if (s.includes('360') || s.includes('640x360')) return 360;
    const m = s.match(/(\d+)x(\d+)/);
    if (m) return Math.max(parseInt(m[2], 10), Math.round(parseInt(m[1], 10) * 9 / 16));
    const p = s.match(/(\d+)p/);
    if (p) return parseInt(p[1], 10);
    return 1;
}

function getHeaders(origin = BASE_URL) {
    return {
        Accept: 'application/json, text/plain, */*',
        Referer: `${origin}/`,
        Origin: origin,
        'User-Agent': USER_AGENT,
    };
}

async function fetchWithFallback(url, headers, sdk, timeout = 8000) {
    try {
        const res = await fetch(url, {
            headers,
            signal: AbortSignal.timeout(timeout),
        });
        if (res.ok) {
            return { ok: true, status: res.status, text: await res.text() };
        }
        if (res.status !== 403 && res.status !== 503) {
            return { ok: false, status: res.status, text: '' };
        }
    } catch { }

    if (sdk?.flareSolverrUrl) {
        const cf = await fetchCloudflare(sdk, url, { headers });
        if (cf?.solution?.status >= 200 && cf?.solution?.status < 300 && cf.response) {
            let text = cf.response;
            const preMatch = text.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
            if (preMatch) text = preMatch[1];
            return { ok: true, status: cf.solution.status, text };
        }
    }

    return null;
}

function extractGateToken(scriptText, cb) {
    let token = '';
    const createEl = (tag) => {
        const upper = String(tag || '').toUpperCase();
        return {
            nodeType: 1,
            tagName: upper,
            nodeName: upper,
            childNodes: [],
            children: [],
            style: {},
            canPlayType: () => '',
            setAttribute: () => { },
            getAttribute: () => null,
        };
    };

    const sandbox = {
        Math,
        String,
        Number,
        Array,
        Object,
        Date,
        RegExp,
        Error,
        TypeError,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
        setTimeout: () => 0,
        clearTimeout: () => { },
        navigator: {
            userAgent: USER_AGENT,
            language: 'en-US',
            languages: ['en-US', 'en'],
            platform: 'Win32',
        },
        location: {
            protocol: 'https:',
            host: 'cno.to',
            hostname: 'cno.to',
            origin: BASE_URL,
            href: `${BASE_URL}/`,
        },
        document: {
            nodeType: 9,
            nodeName: '#document',
            documentElement: {
                nodeType: 1,
                nodeName: 'HTML',
                tagName: 'HTML',
            },
            head: {
                nodeType: 1,
                nodeName: 'HEAD',
                tagName: 'HEAD',
            },
            body: {
                nodeType: 1,
                nodeName: 'BODY',
                tagName: 'BODY',
            },
            createElement: createEl,
            createTextNode: () => ({ nodeType: 3, nodeName: '#text' }),
        },
        [cb]: (val) => {
            if (typeof val === 'string') token = val;
        },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.top = sandbox;
    sandbox.parent = sandbox;
    sandbox.globalThis = sandbox;

    try {
        vm.runInNewContext(scriptText, sandbox, { timeout: 500 });
    } catch { }

    if (GATE_RE.test(token)) return token;

    const match = scriptText.match(/[0-9a-z]{6,8}\.[\w-]{12}\.[\w-]{16}/);
    return match && GATE_RE.test(match[0]) ? match[0] : '';
}

async function getGateToken(sdk) {
    const now = Date.now() / 1000;
    if (gateToken && gateExpires - now > 3600) {
        return gateToken;
    }

    if (gatePromise) return gatePromise;

    gatePromise = (async () => {
        const headers = getHeaders(BASE_URL);
        for (const path of ['/api/s/21/pass.js', '/api/s/21/pass.txt']) {
            const cb = `__p${Math.random().toString(36).slice(2, 12)}`;
            const url = `${BASE_URL}${path}?c=${cb}&_=${Date.now().toString(36)}`;
            const res = await fetchWithFallback(url, headers, sdk, 8000);
            if (!res?.ok || !res.text) continue;
            const token = extractGateToken(res.text, cb);
            if (GATE_RE.test(token)) {
                gateToken = token;
                gateExpires = parseGateExpiry(token);
                return token;
            }
        }
        return '';
    })();

    try {
        return await gatePromise;
    } finally {
        gatePromise = null;
    }
}

function parseStream(raw, label, requestUrl, baseOrigin) {
    if (!raw || raw.includes('"error":')) return null;

    if (raw.includes('#EXTM3U')) {
        const lines = raw.split('\n');
        const hasSeparateAudio = lines.some(l => /^#EXT-X-MEDIA:[^\n]*TYPE=AUDIO/i.test(l.trim()));

        let bestUrl = null;
        let bestQuality = 'Auto';
        let bestWeight = -1;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (line.startsWith('#EXT-X-STREAM-INF:')) {
                const resMatch = line.match(/RESOLUTION=(\d+x\d+)/);
                const quality = resMatch ? resMatch[1] : 'Auto';
                const weight = getQualityWeight(quality);
                const nextLine = lines[i + 1]?.trim();

                if (nextLine && !nextLine.startsWith('#') && weight > bestWeight) {
                    bestWeight = weight;
                    bestQuality = quality;
                    bestUrl = nextLine;
                }
            }
        }

        if (hasSeparateAudio && bestWeight >= 0) {
            return {
                url: requestUrl,
                server: `Cno - ${label} (${bestQuality})`,
                quality: bestQuality,
                type: 'hls',
                headers: {
                    Referer: `${baseOrigin}/`,
                    Origin: baseOrigin,
                },
            };
        }

        if (!bestUrl) {
            for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed && !trimmed.startsWith('#')) {
                    bestUrl = trimmed;
                    break;
                }
            }
        }

        if (bestUrl) {
            const resolvedUrl = new URL(bestUrl, requestUrl).href;
            return {
                url: resolvedUrl,
                server: `Cno - ${label} (${bestQuality})`,
                quality: bestQuality,
                type: 'hls',
                headers: {
                    Referer: `${baseOrigin}/`,
                    Origin: baseOrigin,
                },
            };
        }
    }

    try {
        const json = JSON.parse(raw);
        const jsonUrl = json.url || json.file || json.stream;
        if (jsonUrl && typeof jsonUrl === 'string' && jsonUrl.startsWith('http')) {
            const quality = json.quality || 'Auto';
            return {
                url: jsonUrl,
                server: `Cno - ${label} (${quality})`,
                quality,
                type: jsonUrl.includes('.m3u8') ? 'hls' : 'mp4',
                headers: {
                    Referer: `${baseOrigin}/`,
                    Origin: baseOrigin,
                },
            };
        }
    } catch { }

    return null;
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const metaUrl = isTv
        ? `${BASE_URL}/api/tv/${id}/episode/${s}/${e}`
        : `${BASE_URL}/api/movie/${id}`;

    const headers = getHeaders(BASE_URL);
    const metaRes = await fetchWithFallback(metaUrl, headers, sdk, 10000);
    if (!metaRes?.ok || !metaRes.text) return null;

    let meta;
    try {
        meta = JSON.parse(metaRes.text);
    } catch {
        return null;
    }

    const rawSources = Array.isArray(meta?.sources) ? meta.sources : [];
    const candidates = rawSources.filter(item => item && item.url && item.kind !== 'embed' && !item.sealed);
    if (!candidates.length) return null;

    const needsGate = candidates.some(item => S21_RE.test(item.url));
    const token = needsGate ? await getGateToken(sdk) : '';

    const results = await Promise.all(candidates.map(async (item, i) => {
        let targetUrl = new URL(item.url, BASE_URL).href;
        const targetOrigin = new URL(targetUrl).origin;

        if (S21_RE.test(targetUrl) && token) {
            const u = new URL(targetUrl);
            u.searchParams.set('g', token);
            targetUrl = u.toString();
        }

        const res = await fetchWithFallback(targetUrl, getHeaders(targetOrigin), sdk, 8000);
        if (!res?.ok || !res.text) return null;

        return parseStream(res.text, item.label || `Server ${i + 1}`, targetUrl, targetOrigin);
    }));

    const valid = results.filter(Boolean);
    if (!valid.length) return null;

    valid.sort((a, b) => getQualityWeight(b.quality) - getQualityWeight(a.quality));

    return formatStreamResult(valid);
}