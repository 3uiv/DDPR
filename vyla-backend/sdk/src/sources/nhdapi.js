import https from 'node:https';
import { formatStreamResult, USER_AGENT } from '../utils/helpers.js';

const BASE_URL = 'https://nhdapi.com';

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
    Referer: `${BASE_URL}/`,
    Origin: BASE_URL,
};

function resolveStreamUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    try {
        return new URL(trimmed, BASE_URL).href;
    } catch {
        return '';
    }
}

function detectType(url, declaredType, isM3U8) {
    const declared = String(declaredType || '').toLowerCase();
    const lower = url.toLowerCase();
    if (declared === 'dash' || lower.includes('.mpd')) return 'dash';
    if (declared === 'mp4' || declared === 'file' || declared === 'progressive') {
        return lower.includes('.m3u8') ? 'hls' : 'mp4';
    }
    if (isM3U8 === true || declared.includes('hls') || declared.includes('m3u8') || declared.includes('mpegurl') || lower.includes('.m3u8')) {
        return 'hls';
    }
    if (isM3U8 === false || lower.includes('.mp4')) return 'mp4';
    return 'hls';
}

function comfortRank(q) {
    const m = /(\d{3,4})/.exec(String(q || ''));
    if (!m) return /auto/i.test(String(q || '')) ? 500 : 100;
    const n = parseInt(m[1], 10);
    if (n <= 1080) return n;
    return 1080 - (n - 1080) / 4;
}

export async function getStream(args) {
    const { id, s, e, sdk, config } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const requestPath = isTv
        ? `/stream/tv?id=${encodeURIComponent(id)}&season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}`
        : `/stream/movie?id=${encodeURIComponent(id)}`;

    const referer = isTv
        ? `${BASE_URL}/player/tv/${encodeURIComponent(id)}/${encodeURIComponent(s)}/${encodeURIComponent(e)}`
        : `${BASE_URL}/player/movie/${encodeURIComponent(id)}`;

    const apiKey = args?.nhdApiKey || sdk?.nhdApiKey || '';
    const maxWaitMs = config?.timeout ? Math.min(config.timeout - 3000, 20000) : 18000;

    return new Promise((resolve) => {
        const allUrls = [];
        const seen = new Set();
        let buffer = '';
        let resolved = false;
        let settleTimer = null;

        const finish = () => {
            if (resolved) return;
            resolved = true;
            clearTimeout(hardTimer);
            if (settleTimer !== null) clearTimeout(settleTimer);
            try { req.destroy(); } catch { }
            if (!allUrls.length) return resolve(null);
            allUrls.sort((a, b) => comfortRank(b.quality) - comfortRank(a.quality));
            resolve(formatStreamResult(allUrls));
        };

        const hardTimer = setTimeout(finish, maxWaitMs);

        const processEvent = (event) => {
            if (!event || typeof event !== 'object') return false;
            if (event.type === 'done') return true;
            if (event.type !== 'source' || !event.source) return false;

            const raw = event.source;
            const providerName = raw.label || raw.source || 'Server';
            const entries = [
                { url: raw.url, quality: raw.quality, type: raw.type, isM3U8: raw.isM3U8, headers: raw.headers },
                ...(Array.isArray(raw.allUrls) ? raw.allUrls : []),
            ];

            for (const entry of entries) {
                if (!entry?.url) continue;
                const streamUrl = resolveStreamUrl(entry.url);
                if (!streamUrl || seen.has(streamUrl)) continue;
                seen.add(streamUrl);

                const quality = entry.quality || raw.quality || 'Auto';
                const type = detectType(streamUrl, entry.type || raw.type, entry.isM3U8 ?? raw.isM3U8);
                const headers = (entry.headers && typeof entry.headers === 'object')
                    ? entry.headers
                    : (raw.headers && typeof raw.headers === 'object' ? raw.headers : PLAYBACK_HEADERS);

                allUrls.push({
                    url: streamUrl,
                    server: `NHD - ${providerName}`,
                    quality: /^\d+$/.test(String(quality).trim()) ? `${String(quality).trim()}p` : String(quality).trim() || 'Auto',
                    type,
                    headers,
                });
            }

            if (allUrls.length > 0 && settleTimer === null) {
                settleTimer = setTimeout(finish, 4000);
            }

            return false;
        };

        const processBlock = (block) => {
            const dataLines = [];
            for (const line of block.split('\n')) {
                if (line.startsWith('data:')) {
                    dataLines.push(line.slice(5).trimStart());
                }
            }
            if (!dataLines.length) return false;
            try {
                return processEvent(JSON.parse(dataLines.join('\n')));
            } catch {
                return false;
            }
        };

        const req = https.request({
            hostname: 'nhdapi.com',
            port: 443,
            path: requestPath,
            method: 'GET',
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/event-stream',
                'Accept-Language': 'en-US,en;q=0.9',
                Referer: referer,
                'Sec-Fetch-Dest': 'empty',
                'Sec-Fetch-Mode': 'cors',
                'Sec-Fetch-Site': 'same-origin',
                Connection: 'keep-alive',
                ...(apiKey ? { 'x-vyla-key': apiKey } : {}),
            },
            timeout: maxWaitMs,
        }, (res) => {
            if (res.statusCode !== 200) {
                res.resume();
                return finish();
            }

            res.setEncoding('utf8');

            res.on('data', (chunk) => {
                buffer += chunk.replace(/\r\n/g, '\n');
                let edge;
                while ((edge = buffer.indexOf('\n\n')) !== -1) {
                    const shouldStop = processBlock(buffer.slice(0, edge));
                    buffer = buffer.slice(edge + 2);
                    if (shouldStop) {
                        return finish();
                    }
                }
            });

            res.on('end', () => {
                if (buffer.trim()) {
                    processBlock(buffer);
                }
                finish();
            });

            res.on('error', finish);
        });

        req.on('timeout', finish);
        req.on('error', finish);
        req.end();
    });
}