import crypto from 'node:crypto';
import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://vidnext.pro';
const CONFIG_TTL_MS = 30 * 60 * 1000;

let cachedConfig = null;
let cachedAt = 0;
let configPromise = null;

function extractVarHex64(js, varName) {
    if (!varName) return '';
    const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:var|let|const|,)\\s*${escaped}\\s*=\\s*[\`'"]([0-9a-f]{64})[\`'"]`, 'i');
    return js.match(re)?.[1] || '';
}

function parseBundleConfig(js) {
    let playerKey = '';
    let decKey = '';

    const adjMatch = js.match(
        /[\`'"]([0-9a-f]{64})[\`'"]\s*,\s*[A-Za-z_$][\w$]*\s*=\s*[\`'"]([0-9a-f]{64})[\`'"]\s*,\s*[A-Za-z_$][\w$]*\s*=\s*[\`'"]\/api\/stream\/subs\//i
    );
    if (adjMatch) {
        playerKey = adjMatch[1];
        decKey = adjMatch[2];
    }

    if (!playerKey) {
        const pkVar = js.match(/["']x-player-key["']\s*:\s*([A-Za-z_$][\w$]*)/)?.[1];
        playerKey = extractVarHex64(js, pkVar);
    }

    if (!decKey) {
        const dkVar = js.match(/([A-Za-z_$][\w$]*)\.match\(\/\.\.\/g\)/)?.[1];
        decKey = extractVarHex64(js, dkVar);
    }

    const servers = [];
    const arrMatch = js.match(
        /\[(?:\s*\{\s*["']?key["']?\s*:\s*[\`'"][^`'"]+[\`'"]\s*,\s*["']?label["']?\s*:\s*[\`'"][^`'"]+[\`'"]\s*,[^}]+\}\s*,?)+\]/
    );
    if (arrMatch) {
        const entryRe = /["']?key["']?\s*:\s*[\`'"]([^`'"]+)[\`'"]\s*,\s*["']?label["']?\s*:\s*[\`'"]([^`'"]+)[\`'"]/g;
        let m;
        while ((m = entryRe.exec(arrMatch[0])) !== null) {
            servers.push({ key: m[1], label: m[2] });
        }
    }

    if (!playerKey || !decKey || !servers.length) return null;

    return { playerKey, decKey, servers };
}

async function getLiveConfig(playerUrl, forceRefresh = false) {
    if (!forceRefresh && cachedConfig && Date.now() - cachedAt < CONFIG_TTL_MS) {
        return cachedConfig;
    }
    if (!forceRefresh && configPromise) return configPromise;

    configPromise = (async () => {
        try {
            const htmlRes = await fetch(playerUrl, {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
                signal: AbortSignal.timeout(8000),
            });
            if (!htmlRes.ok) return null;
            const html = await htmlRes.text();
            const scriptMatch =
                html.match(/src=["'](\/assets\/index-[^"']+\.js)["']/i) ||
                html.match(/(\/assets\/index-[A-Za-z0-9_-]+\.js)/i);
            if (!scriptMatch?.[1]) return null;

            const jsRes = await fetch(`${BASE_URL}${scriptMatch[1]}`, {
                headers: {
                    'User-Agent': USER_AGENT,
                    Referer: playerUrl,
                },
                signal: AbortSignal.timeout(10000),
            });
            if (!jsRes.ok) return null;
            const js = await jsRes.text();
            const parsed = parseBundleConfig(js);
            if (!parsed) return null;

            cachedConfig = parsed;
            cachedAt = Date.now();
            return cachedConfig;
        } catch {
            return cachedConfig;
        } finally {
            configPromise = null;
        }
    })();

    return configPromise;
}

function decryptLink(encLink, hexKey) {
    if (!encLink || typeof encLink !== 'string' || !hexKey) return null;
    try {
        const raw = Buffer.from(encLink, 'base64url');
        if (raw.length <= 28) return null;
        const key = Buffer.from(hexKey, 'hex');
        const iv = raw.subarray(0, 12);
        const ciphertext = raw.subarray(12, raw.length - 16);
        const tag = raw.subarray(raw.length - 16);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8').trim();
        return plain.startsWith('http') ? plain : null;
    } catch {
        return null;
    }
}

async function fetchServerStreams(srv, apiPath, referer, cfg) {
    const query = srv.key && srv.key !== 'vidly' ? `?source=${encodeURIComponent(srv.key)}` : '';
    const res = await fetch(`${BASE_URL}/api/stream${apiPath}${query}`, {
        headers: {
            'User-Agent': USER_AGENT,
            Accept: '*/*',
            Referer: referer,
            'x-player-key': cfg.playerKey,
        },
        signal: AbortSignal.timeout(8000),
    });

    if (res.status === 401 || res.status === 403) {
        return { authError: true, streams: [] };
    }
    if (!res.ok) return { authError: false, streams: [] };

    const data = await res.json().catch(() => null);
    if (!data?.result || !Array.isArray(data.sources) || !data.sources.length) {
        return { authError: false, streams: [] };
    }

    const playbackHeaders = {
        'User-Agent': USER_AGENT,
        Referer: `${BASE_URL}/`,
        Origin: BASE_URL,
    };

    const streams = [];
    for (const src of data.sources) {
        const streamUrl = src?.link
            ? decryptLink(src.link, cfg.decKey)
            : (typeof src?.url === 'string' && src.url.startsWith('http') ? src.url : null);
        if (!streamUrl) continue;

        const type = /\.mpd(\?|$)/i.test(streamUrl)
            ? 'dash'
            : /\.mp4(\?|$)/i.test(streamUrl)
                ? 'mp4'
                : 'hls';

        streams.push({
            url: streamUrl,
            server: `VidNext - ${srv.label || srv.key}`,
            quality: src.quality || 'Auto',
            type,
            headers: playbackHeaders,
        });
    }

    return { authError: false, streams };
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiPath = isTv
        ? `/v1/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `/v1/movie/${encodeURIComponent(id)}`;
    const referer = isTv
        ? `${BASE_URL}/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/movie/${encodeURIComponent(id)}`;

    try {
        const runQuery = async cfg => {
            const settled = await Promise.allSettled(
                cfg.servers.map(srv => fetchServerStreams(srv, apiPath, referer, cfg))
            );
            let hadAuthError = false;
            const allUrls = [];
            const seen = new Set();

            for (const r of settled) {
                if (r.status !== 'fulfilled' || !r.value) continue;
                if (r.value.authError) hadAuthError = true;
                for (const item of r.value.streams) {
                    if (!item?.url || seen.has(item.url)) continue;
                    seen.add(item.url);
                    allUrls.push(item);
                }
            }
            return { allUrls, hadAuthError };
        };

        const cfg = await getLiveConfig(referer, false);
        if (!cfg) return null;

        let { allUrls, hadAuthError } = await runQuery(cfg);

        if (!allUrls.length && hadAuthError) {
            const freshCfg = await getLiveConfig(referer, true);
            if (freshCfg) {
                ({ allUrls } = await runQuery(freshCfg));
            }
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}