import vm from 'node:vm';
import { fetchText, formatStreamResult, resolveImdbId, resolveTmdbKey, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://vegaplay.im/';
const FALLBACK_SEAL_KEY = Buffer.from('cGE0dS1zdHJlYW0tc2VhbC12MQ==', 'base64').toString('utf8');

function decodeSealedUrl(value, overrideKey) {
    if (typeof value !== 'string') return '';
    if (!value.startsWith('pa!~')) return value;
    try {
        const key = overrideKey || FALLBACK_SEAL_KEY;
        const raw = Buffer.from(value.slice(4), 'base64url').toString('latin1');
        return Array.from(raw, (ch, i) =>
            String.fromCharCode(ch.charCodeAt(0) ^ key.charCodeAt(i % key.length))
        ).join('');
    } catch {
        return '';
    }
}

function normalizePlayableUrl(candidate) {
    if (typeof candidate !== 'string') return null;
    const trimmed = candidate.trim();
    if (!trimmed || /[\x00-\x20\x7f-\uffff]/.test(trimmed)) return null;
    const full = trimmed.startsWith('/') ? `${BASE_URL}${trimmed}` : trimmed;
    if (full.length < 16 || !/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\//.test(full)) return null;
    return full;
}

function extractPlayerState(html) {
    const marker = html.indexOf('window.__PA_PLAY__');
    const start = marker < 0 ? -1 : html.indexOf('{', marker);
    if (start < 0) return null;

    let depth = 0;
    let inStr = false;
    let escaped = false;

    for (let i = start; i < html.length; i++) {
        const ch = html[i];
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (ch === '"') {
            inStr = !inStr;
            continue;
        }
        if (inStr) continue;
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(html.slice(start, i + 1));
                } catch {
                    return null;
                }
            }
        }
    }

    return null;
}

function extractInlineScripts(html) {
    const scripts = [];
    const re = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        if (m[1]) scripts.push(m[1]);
    }
    return scripts;
}

async function unlockPlayerState(html, pageUrl) {
    const scripts = extractInlineScripts(html);
    const playScript = scripts.find(s => s.includes('window.__PA_PLAY__'));
    const guardScript = scripts.find(s =>
        s.includes('__PA_LOCK_START__') ||
        (s.includes('DisableDevtool') && s.includes('playarchive_adev'))
    );

    if (!playScript || !guardScript) {
        return { state: extractPlayerState(html), series: null, unseal: null };
    }

    const parsedUrl = new URL(pageUrl);
    const sandbox = {
        Math,
        String,
        Number,
        Boolean,
        Array,
        Object,
        Date,
        RegExp,
        Error,
        TypeError,
        ReferenceError,
        JSON,
        Promise,
        Int32Array,
        Uint8Array,
        TextEncoder,
        TextDecoder,
        URL,
        URLSearchParams,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
        decodeURIComponent,
        encodeURIComponent,
        escape,
        unescape,
        atob: str => Buffer.from(str, 'base64').toString('binary'),
        btoa: str => Buffer.from(str, 'binary').toString('base64'),
        setTimeout,
        clearTimeout,
        setInterval: () => 0,
        clearInterval: () => { },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        navigator: {
            userAgent: USER_AGENT,
            platform: 'Win32',
            maxTouchPoints: 0,
            hardwareConcurrency: 4,
            language: 'en-US',
            languages: ['en-US', 'en'],
        },
        location: {
            host: parsedUrl.host,
            hostname: parsedUrl.hostname,
            origin: parsedUrl.origin,
            href: pageUrl,
            pathname: parsedUrl.pathname,
            search: parsedUrl.search,
            hash: '',
            replace: () => { },
        },
        screen: {
            orientation: {
                addEventListener: () => { },
            },
        },
        document: {
            cookie: 'playarchive_adev=1',
            documentElement: {
                classList: {
                    add: () => { },
                    remove: () => { },
                },
            },
            querySelector: () => null,
            getElementById: () => null,
        },
        addEventListener: () => { },
    };

    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    try {
        vm.runInNewContext(playScript, sandbox, { timeout: 2000 });
        vm.runInNewContext(guardScript, sandbox, { timeout: 3000 });

        const deadline = Date.now() + 6000;
        while (!sandbox.__PA_GUARD_OK__ && !sandbox.__PA_GUARD_BLOCKED__ && Date.now() < deadline) {
            await new Promise(r => setTimeout(r, 15));
        }

        return {
            state: sandbox.__PA_PLAY__ || null,
            series: sandbox.__PA_SERIES__ || sandbox.__PA_SERIES_DEMO__ || null,
            unseal: typeof sandbox.__PA_UNSEAL__ === 'function' ? sandbox.__PA_UNSEAL__ : null,
        };
    } catch {
        return { state: extractPlayerState(html), series: null, unseal: null };
    }
}

function getHeight(stream) {
    const heights = (stream?.qualities || []).map(q => {
        const match = String(q?.label || q?.slug || '').match(/\d{3,4}/);
        return parseInt(q?.height, 10) || (match ? parseInt(match[0], 10) : 0);
    });
    return Math.max(0, ...heights);
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const imdbId = await resolveImdbId(id, isTv, apiKey);
    if (!imdbId) return null;

    const pad = n => String(n).padStart(2, '0');
    const pageUrl = isTv
        ? `${BASE_URL}/series/${imdbId}/s-${pad(s)}/ep-${pad(e)}`
        : `${BASE_URL}/watch/${imdbId}`;

    try {
        const html = await fetchText(pageUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(10000),
        });

        if (!html) return null;

        let state = extractPlayerState(html);
        let series = null;
        let vmUnseal = null;

        if (state?.k) {
            const unlocked = await unlockPlayerState(html, pageUrl);
            if (unlocked.state) state = unlocked.state;
            series = unlocked.series;
            vmUnseal = unlocked.unseal;
        }

        if (!state || !state.ok) return null;

        const keyMatch = html.match(/window\.__PA_SEAL_KEY__\s*=\s*"([^"]+)"/);
        const siteKey = keyMatch ? keyMatch[1] : null;
        const playbackHeaders = {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_URL}/`,
            Origin: BASE_URL,
        };

        const resolveRawUrl = raw => {
            if (!raw || typeof raw !== 'string') return null;
            const direct = normalizePlayableUrl(raw);
            if (direct) return direct;
            if (vmUnseal) {
                try {
                    const u = normalizePlayableUrl(vmUnseal(raw));
                    if (u) return u;
                } catch { }
            }
            let decoded = decodeSealedUrl(raw, siteKey);
            if (!normalizePlayableUrl(decoded) && siteKey) {
                decoded = decodeSealedUrl(raw);
            }
            return normalizePlayableUrl(decoded);
        };

        const rawStreams = Array.isArray(state.streams) ? [...state.streams] : [];
        if (state.item?.video_url) {
            rawStreams.push({
                m3u8_url: state.item.video_url,
                qualities: state.item.qualities,
                languages: state.item.languages,
                label: state.item.print_name,
            });
        }
        if (isTv && series?.seasons) {
            const ep = series.seasons[String(Number(s))]?.episodes?.[String(Number(e))];
            if (ep?.hls) {
                rawStreams.push({
                    m3u8_url: ep.hls,
                    qualities: ep.qualities,
                    languages: ep.languages,
                    label: ep.title,
                });
            }
        }

        const seen = new Set();
        const candidates = rawStreams
            .filter(item => item && item.m3u8_url)
            .map(item => {
                const url = resolveRawUrl(item.m3u8_url);
                const height = getHeight(item);
                const langs = (item.languages || []).map(l => l && l.name).filter(Boolean);
                return { url, height, langs, label: item.label };
            })
            .filter(c => c.url && (c.height === 0 || c.height >= 720) && !seen.has(c.url) && seen.add(c.url))
            .sort((a, b) => b.height - a.height);

        const allUrls = candidates.map((c, idx) => {
            const langLabel = c.langs.length > 2
                ? 'Multi-Dub'
                : c.langs.length
                    ? c.langs.join(' / ')
                    : c.label || `Server ${idx + 1}`;
            const quality = c.height >= 2160 ? '2160p' : c.height > 0 ? `${c.height}p` : 'Auto';

            return {
                url: c.url,
                server: `Play4u - ${langLabel}`,
                quality,
                type: 'hls',
                headers: playbackHeaders,
            };
        });

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}