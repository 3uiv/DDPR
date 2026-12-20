import { formatStreamResult } from '../utils/helpers.js';

const API_BASE = 'https://api.cyneva.space';
const SITE_ORIGIN = 'https://cyneva.space';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    'User-Agent': UA,
    Accept: 'text/event-stream',
    Origin: SITE_ORIGIN,
    Referer: `${SITE_ORIGIN}/`,
    'Accept-Language': 'en-US,en;q=0.9',
};

function unwrapSourceUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;

    if (rawUrl.startsWith('http')) {
        return {
            url: rawUrl,
            headers: {
                'User-Agent': UA,
                Referer: `${SITE_ORIGIN}/`,
                Origin: SITE_ORIGIN,
            },
        };
    }

    try {
        const full = new URL(rawUrl, API_BASE);
        const token = full.searchParams.get('token');
        if (token && token.includes('.')) {
            const parts = token.split('.');
            if (parts[1]) {
                const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
                if (payload?.u && typeof payload.u === 'string' && payload.u.startsWith('http')) {
                    const headers = {
                        'User-Agent': UA,
                        ...(payload.h && typeof payload.h === 'object' ? payload.h : {}),
                    };
                    return { url: payload.u, headers };
                }
            }
        }

        return {
            url: full.href,
            headers: {
                'User-Agent': UA,
                Referer: `${SITE_ORIGIN}/`,
                Origin: SITE_ORIGIN,
            },
        };
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, config } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const targetUrl = isTv
        ? `${API_BASE}/api/v1/streams/tv/${encodeURIComponent(id)}/sse?season=${encodeURIComponent(s)}&episode=${encodeURIComponent(e)}&lang=en&mode=balanced&hevc=1`
        : `${API_BASE}/api/v1/streams/movie/${encodeURIComponent(id)}/sse?lang=en&mode=balanced&hevc=1`;

    try {
        const res = await fetch(targetUrl, {
            headers: HEADERS,
            signal: AbortSignal.timeout(config?.timeout || 20000),
        });

        if (!res.ok || !res.body) return null;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = '';
        let latestSources = [];

        const processLine = line => {
            const trimmed = line.trim();
            if (!trimmed) {
                currentEvent = '';
                return false;
            }
            if (trimmed.startsWith('event:')) {
                currentEvent = trimmed.slice(6).trim();
                return false;
            }
            if (trimmed.startsWith('data:')) {
                const jsonStr = trimmed.slice(5).trim();
                if (!jsonStr) return false;
                try {
                    const data = JSON.parse(jsonStr);
                    if (Array.isArray(data?.sources) && data.sources.length > 0) {
                        latestSources = data.sources;
                    }
                } catch { }
                if (currentEvent === 'complete') {
                    return true;
                }
            }
            return false;
        };

        outer: while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                if (processLine(line)) {
                    try { await reader.cancel(); } catch { }
                    break outer;
                }
            }
        }

        if (buffer.trim()) {
            processLine(buffer);
        }

        if (!latestSources.length) return null;

        const allUrls = [];
        const seen = new Set();

        for (const src of latestSources) {
            const unwrapped = unwrapSourceUrl(src?.url);
            if (!unwrapped?.url || seen.has(unwrapped.url)) continue;
            seen.add(unwrapped.url);

            const quality = src.quality || (src.resolution ? `${src.resolution}p` : 'Auto');
            const type = src.kind === 'mp4'
                ? 'mp4'
                : src.kind === 'dash' || unwrapped.url.includes('.mpd')
                    ? 'dash'
                    : unwrapped.url.includes('.mp4')
                        ? 'mp4'
                        : 'hls';

            allUrls.push({
                url: unwrapped.url,
                server: `Cyneva - ${src.serverName || src.providerLabel || src.providerId || 'Direct'}`,
                quality,
                type,
                headers: unwrapped.headers,
            });
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}