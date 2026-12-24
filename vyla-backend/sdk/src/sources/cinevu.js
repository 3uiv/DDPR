import zlib from 'node:zlib';
import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const API_BASE = 'https://api.cinevu.icu';
const SITE_ORIGIN = 'https://movisu.app';
const SOURCES = ['solis', 'gucci', 'aether', 'vale', 'celine', 'prada'];
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const API_HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    Origin: SITE_ORIGIN,
    Referer: `${SITE_ORIGIN}/`,
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${SITE_ORIGIN}/`,
    Origin: SITE_ORIGIN,
};

function toAbsoluteUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
        return new URL(rawUrl, API_BASE).href;
    } catch {
        return '';
    }
}

function detectType(url, format) {
    const fmt = String(format || '').toLowerCase();
    const lower = String(url || '').toLowerCase();
    if (fmt === 'dash' || /\.mpd(\?|#|$)/i.test(lower)) return 'dash';
    if (fmt === 'mp4' || /\.mp4(\?|#|$)/i.test(lower)) return 'mp4';
    return 'hls';
}

function extractEntries(payload, sourceId, audio) {
    const body = payload?.data || payload?.result || payload;
    if (!body || typeof body !== 'object') return [];

    const label = sourceId.charAt(0).toUpperCase() + sourceId.slice(1);
    const variants = body.sources || body.streams || body.providers || (body[sourceId] ? body : null);

    let selected = body.url && (!body.source || String(body.source).toLowerCase() === sourceId)
        ? body
        : variants && !Array.isArray(variants)
            ? variants[sourceId]
            : null;

    if (!selected && Array.isArray(variants)) {
        selected = variants.find(item =>
            item && [item.source, item.provider, item.id, item.name].some(name => String(name || '').toLowerCase() === sourceId)
        );
    }

    if (!selected) {
        if (variants && (Array.isArray(variants) ? variants.some(item => item && typeof item === 'object') : typeof variants === 'object')) {
            if (!Array.isArray(variants)) return [];
            selected = variants[0];
        } else if (body.source && String(body.source).toLowerCase() !== sourceId) {
            return [];
        } else {
            selected = body;
        }
    }

    const candidates = Array.isArray(body.streams) && body.streams.length
        ? [selected, ...body.streams]
        : [selected];

    const out = [];
    const seen = new Set();

    for (const entry of candidates) {
        if (!entry || typeof entry !== 'object') continue;
        const stream = entry.stream || entry;
        const format = entry.format || body.format || '';
        const headers = {
            ...PLAYBACK_HEADERS,
            ...(body.headers && typeof body.headers === 'object' ? body.headers : {}),
            ...(entry.headers && typeof entry.headers === 'object' ? entry.headers : {}),
        };

        const qualities = Array.isArray(entry.qualities || stream.qualities)
            ? (entry.qualities || stream.qualities)
            : [];

        for (const q of qualities) {
            const qUrl = toAbsoluteUrl(q?.url);
            if (!qUrl || seen.has(qUrl)) continue;
            seen.add(qUrl);
            const qLabel = q.label ? String(q.label).trim() : 'Auto';
            out.push({
                url: qUrl,
                server: `Cinevu - ${label} (${qLabel})`,
                quality: qLabel,
                type: detectType(qUrl, q.format || format),
                headers,
            });
        }

        const rawUrl = typeof stream === 'string'
            ? stream
            : (stream?.url || stream?.stream_url || stream?.streamUrl || stream?.file || stream?.link);
        const mainUrl = toAbsoluteUrl(rawUrl);
        if (mainUrl && !seen.has(mainUrl)) {
            seen.add(mainUrl);
            const audioSuffix = audio ? ` (${audio})` : '';
            out.push({
                url: mainUrl,
                server: `Cinevu - ${label}${audioSuffix}`,
                quality: entry.quality || 'Auto',
                type: detectType(mainUrl, format),
                headers,
            });
        }
    }

    return out;
}

async function fetchSource(sourceId, path, audio) {
    const query = new URLSearchParams({ source: sourceId });
    if (audio && (sourceId === 'gucci' || sourceId === 'prada')) {
        query.set('audio', audio);
    }

    const res = await fetch(`${API_BASE}${path}?${query.toString()}`, {
        headers: API_HEADERS,
        signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) return [];
    const payload = await res.json().catch(() => null);
    if (!payload) return [];

    return extractEntries(payload, sourceId, audio);
}

function decodePradaPng(buf) {
    if (!buf || buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
        return buf;
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    const idat = [];
    let ended = false;

    while (offset + 12 <= buf.length) {
        const length = buf.readUInt32BE(offset);
        const start = offset + 8;
        const end = start + length;
        if (end + 4 > buf.length) return buf;
        const type = buf.subarray(offset + 4, start).toString('ascii');
        if (type === 'IHDR') {
            if (length !== 13) return buf;
            width = buf.readUInt32BE(start);
            height = buf.readUInt32BE(start + 4);
            if (buf[start + 8] !== 8 || buf[start + 9] !== 2 || buf[start + 12] !== 0) return buf;
        } else if (type === 'IDAT') {
            idat.push(buf.subarray(start, end));
        } else if (type === 'IEND') {
            ended = true;
            break;
        }
        offset = end + 4;
    }

    const rowBytes = width * 3;
    const pixelBytes = rowBytes * height;
    if (!ended || !idat.length || !width || !height || pixelBytes < 12) return buf;

    const inflated = zlib.inflateSync(Buffer.concat(idat));
    if (inflated.length !== (rowBytes + 1) * height) return buf;

    const pixels = Buffer.allocUnsafe(pixelBytes);
    for (let y = 0; y < height; y++) {
        const filter = inflated[y * (rowBytes + 1)];
        if (filter > 4) return buf;
        for (let x = 0; x < rowBytes; x++) {
            const at = y * rowBytes + x;
            const left = x >= 3 ? pixels[at - 3] : 0;
            const up = y ? pixels[at - rowBytes] : 0;
            const upperLeft = y && x >= 3 ? pixels[at - rowBytes - 3] : 0;
            let predictor = 0;
            if (filter === 1) predictor = left;
            else if (filter === 2) predictor = up;
            else if (filter === 3) predictor = (left + up) >> 1;
            else if (filter === 4) {
                const p = left + up - upperLeft;
                const a = Math.abs(p - left);
                const b = Math.abs(p - up);
                const c = Math.abs(p - upperLeft);
                predictor = a <= b && a <= c ? left : (b <= c ? up : upperLeft);
            }
            pixels[at] = (inflated[y * (rowBytes + 1) + 1 + x] + predictor) & 255;
        }
    }

    if (pixels.subarray(0, 4).toString('ascii') !== 'FLYX') return buf;
    const high = pixels.readUInt32BE(4);
    const low = pixels.readUInt32BE(8);
    const len = high * 0x100000000 + low;
    if (!Number.isSafeInteger(len) || !len || len > pixels.length - 12) return buf;

    return pixels.subarray(12, 12 + len);
}

export async function getStream(args) {
    const { id, s, e, audio } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const path = isTv
        ? `/api/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `/api/movie/${encodeURIComponent(id)}`;

    try {
        const settled = await Promise.allSettled(
            SOURCES.map(sourceId => fetchSource(sourceId, path, audio || ''))
        );

        const allUrls = [];
        const seen = new Set();

        for (const r of settled) {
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

export async function proxyStream({ url, res, headers, proxyUtils: { fetchUpstream, rewriteM3u8 } }) {
    try {
        const reqHeaders = headers || PLAYBACK_HEADERS;
        const upstream = await fetchUpstream(url, 0, reqHeaders);
        if (!upstream) return res.end();

        const ct = (upstream.headers?.['content-type'] || '').toLowerCase();
        const isM3u8 = ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8?(\?|$)/i.test(url);

        if (isM3u8) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            const body = Buffer.concat(chunks).toString('utf8');
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.end(rewriteM3u8(body, url, '&cv=1'));
        }

        if (ct.includes('image/png') || /\.png(\?|$)/i.test(url)) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            const buf = decodePradaPng(Buffer.concat(chunks));
            res.setHeader('Content-Type', 'video/mp2t');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.end(buf);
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