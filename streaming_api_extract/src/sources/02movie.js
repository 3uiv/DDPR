import crypto from 'node:crypto';
import { USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://02movie.com';
const KEY = crypto.createHash('sha256').update(['o2by', 'M0v1e', 'S3cur', 'Ek3y!'].join('_')).digest();

function decryptPayload(encryptedBase64) {
    const packed = Buffer.from(encryptedBase64, 'base64');
    if (packed.length < 28) return null;
    const iv = packed.subarray(0, 12);
    const authTag = packed.subarray(12, 28);
    const ciphertext = packed.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
}

async function fetchToken(tokenUrl, referer) {
    try {
        const res = await fetch(tokenUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: referer,
                Accept: '*/*',
            },
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;
        const json = await res.json().catch(() => null);
        return typeof json?.token === 'string' && json.token ? json.token : null;
    } catch {
        return null;
    }
}

async function fetchDecryptedJson(url, referer) {
    try {
        const res = await fetch(url, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: referer,
                Accept: '*/*',
            },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        const json = await res.json().catch(() => null);
        if (!json) return null;
        if (typeof json._e === 'string') {
            return decryptPayload(json._e);
        }
        return json;
    } catch {
        return null;
    }
}

function normalizeQuality(raw) {
    const q = String(raw || '').trim();
    if (!q) return 'Auto';
    if (/^2160p?$/i.test(q) || /\b4k\b/i.test(q)) return '4K';
    if (/^\d+$/.test(q)) return `${q}p`;
    if (/\d+p/i.test(q)) return q.match(/(\d+p)/i)[1].toLowerCase();
    if (/\bhd\b/i.test(q)) return '720p';
    if (/\bstandard\b/i.test(q)) return '480p';
    return q;
}

function qualityWeight(q) {
    const s = String(q || '').toLowerCase();
    if (s.includes('4k') || s.includes('2160')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080')) return 1080;
    if (s.includes('720') || s.includes('hd')) return 720;
    if (s.includes('480') || s.includes('standard')) return 480;
    if (s.includes('360')) return 360;
    return parseInt(s, 10) || 0;
}

function detectType(url, format) {
    const fmt = String(format || '').toLowerCase();
    const lower = String(url || '').toLowerCase();
    if (fmt === 'hls' || fmt === 'm3u8' || lower.includes('.m3u8')) return 'hls';
    if (fmt === 'dash' || fmt === 'mpd' || lower.includes('.mpd')) return 'dash';
    if (fmt === 'mkv' || lower.includes('.mkv')) return 'mkv';
    return 'mp4';
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const encId = encodeURIComponent(String(id));
    const referer = isTv
        ? `${BASE_URL}/tv-shows/${encId}`
        : `${BASE_URL}/movie/${encId}`;

    const tokenUrl = isTv
        ? `${BASE_URL}/api/tv/download-token?id=${encId}&season=${encodeURIComponent(String(s))}&episode=${encodeURIComponent(String(e))}`
        : `${BASE_URL}/api/movies/download-token?id=${encId}`;

    const token = await fetchToken(tokenUrl, referer);
    if (!token) return null;

    const encToken = encodeURIComponent(token);

    let primaryData = null;
    let fallbackData = null;

    if (isTv) {
        const tvUrl = `${BASE_URL}/api/tv/download?id=${encId}&season=${encodeURIComponent(String(s))}&episode=${encodeURIComponent(String(e))}&t=${encToken}`;
        primaryData = await fetchDecryptedJson(tvUrl, referer);
    } else {
        const primaryUrl = `${BASE_URL}/api/movies/download?id=${encId}&t=${encToken}`;
        const fallbackUrl = `${BASE_URL}/api/movies/fallback?tmdbId=${encId}&t=${encToken}`;
        [primaryData, fallbackData] = await Promise.all([
            fetchDecryptedJson(primaryUrl, referer),
            fetchDecryptedJson(fallbackUrl, referer),
        ]);
    }

    const playbackHeaders = {
        'User-Agent': USER_AGENT,
        Referer: `${BASE_URL}/`,
        Origin: BASE_URL,
    };

    const allUrls = [];
    const seen = new Set();

    const addEntry = (rawUrl, rawQuality, rawFormat, serverLabel) => {
        if (!rawUrl || typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl)) return;
        if (seen.has(rawUrl)) return;
        seen.add(rawUrl);
        const quality = normalizeQuality(rawQuality);
        allUrls.push({
            url: rawUrl,
            server: `${serverLabel} (${quality})`,
            quality,
            type: detectType(rawUrl, rawFormat),
            headers: playbackHeaders,
        });
    };

    if (Array.isArray(primaryData?.downloadOptions)) {
        for (const opt of primaryData.downloadOptions) {
            addEntry(opt?.url, opt?.quality, opt?.format, '02Movie - Server 1');
        }
    }
    if (Array.isArray(primaryData?.links)) {
        for (const link of primaryData.links) {
            addEntry(link?.downloadLink || link?.url, link?.quality, link?.format, '02Movie - Server 1');
        }
    }
    if (Array.isArray(primaryData?.sources)) {
        for (const src of primaryData.sources) {
            addEntry(src?.url || src?.file, src?.quality, src?.format || src?.type, '02Movie - Server 1');
        }
    }
    if (typeof primaryData?.url === 'string') {
        addEntry(primaryData.url, primaryData.quality, primaryData.format, '02Movie - Server 1');
    }

    if (Array.isArray(fallbackData?.links)) {
        for (const link of fallbackData.links) {
            addEntry(link?.downloadLink || link?.url, link?.quality, link?.format, '02Movie - Server 2');
        }
    }
    if (Array.isArray(fallbackData?.downloadOptions)) {
        for (const opt of fallbackData.downloadOptions) {
            addEntry(opt?.url, opt?.quality, opt?.format, '02Movie - Server 2');
        }
    }

    if (!allUrls.length) return null;

    allUrls.sort((a, b) => qualityWeight(b.quality) - qualityWeight(a.quality));

    return {
        url: allUrls[0].url,
        headers: allUrls[0].headers,
        allUrls,
    };
}