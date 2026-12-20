import { fetchText, formatStreamResult } from '../utils/helpers.js';

const BASE_URL = 'https://embed.lemovie.site';
const SITE_REFERER = 'https://lemovie.site/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const DEFAULT_XOR_KEY = 0xA5;

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function findPayloadStart(bytes) {
    if (bytes.length >= 2963 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 2963;
    }
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let offset = 8;
        while (offset + 12 <= bytes.length) {
            const size = view.getUint32(offset);
            if (size > bytes.length - offset - 12) break;
            const isEnd = bytes[offset + 4] === 0x49 && bytes[offset + 5] === 0x45 && bytes[offset + 6] === 0x4e && bytes[offset + 7] === 0x44;
            offset += size + 12;
            if (isEnd) return offset;
        }
    }
    return 0;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const pageUrl = isTv
        ? `${BASE_URL}/embed/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/embed/movie/${encodeURIComponent(id)}`;

    try {
        const html = await fetchText(pageUrl, {
            headers: {
                'User-Agent': UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                Referer: SITE_REFERER,
            },
            signal: AbortSignal.timeout(10000),
        });

        if (!html) return null;

        const streamMatch = html.match(/const\s+streamUrl\s*=\s*["']([^"']+)["']/);
        if (!streamMatch?.[1]) return null;

        const fullUrl = new URL(streamMatch[1], BASE_URL).href;
        if (!fullUrl.startsWith('http')) return null;

        const allUrls = [{
            url: fullUrl,
            server: 'LEMovie',
            quality: 'Auto',
            type: fullUrl.includes('.mpd') ? 'dash' : fullUrl.includes('.mp4') ? 'mp4' : 'hls',
            headers: PLAYBACK_HEADERS,
        }];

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
            return res.end(rewriteM3u8(body, url, '&lem=1'));
        }

        let isExternalCdn = false;
        try {
            isExternalCdn = new URL(url).origin !== BASE_URL;
        } catch { }

        if (isExternalCdn) {
            const chunks = [];
            for await (const c of upstream) chunks.push(c);
            const bytes = new Uint8Array(Buffer.concat(chunks));
            const start = findPayloadStart(bytes);
            const payload = bytes.subarray(start);
            for (let i = 0; i < payload.length; i++) {
                payload[i] ^= DEFAULT_XOR_KEY;
            }
            res.setHeader('Content-Type', 'video/mp2t');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.end(Buffer.from(payload));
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