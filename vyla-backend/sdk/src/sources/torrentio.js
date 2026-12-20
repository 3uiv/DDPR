import https from 'node:https';

const PLAYBACK_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0',
    'Referer': 'https://stream.vidplay.to/',
    'Origin': 'https://stream.vidplay.to',
};

export async function getStream(args) {
    const { id, s, e } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const requestPath = isTv
        ? `/v1/sources/stream?type=tv&id=${id}&s=${s}&e=${e}`
        : `/v1/sources/stream?type=movie&id=${id}`;

    return new Promise((resolve) => {
        const options = {
            hostname: 's.torrentio.to',
            port: 443,
            path: requestPath,
            method: 'GET',
            headers: {
                'Accept': 'text/event-stream',
                'Accept-Language': 'en-US,en;q=0.9',
                'Origin': 'https://stream.vidplay.to',
                'Referer': 'https://stream.vidplay.to/',
                'Sec-CH-UA': '"Not-A.Brand";v="99", "Microsoft Edge";v="157", "Chromium";v="157"',
                'Sec-CH-UA-Mobile': '?0',
                'Sec-CH-UA-Platform': '"Windows"',
                'Sec-Fetch-Dest': 'empty',
                'Sec-Fetch-Mode': 'cors',
                'Sec-Fetch-Site': 'cross-site',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0',
                'Connection': 'keep-alive',
            },
            timeout: 25000,
        };

        const allUrls = [];
        const seen = new Set();
        let buffer = '';
        let resolved = false;

        const done = (result) => {
            if (resolved) return;
            resolved = true;
            try { req.destroy(); } catch { }
            resolve(result);
        };

        const req = https.request(options, (res) => {
            if (res.statusCode !== 200) {
                return done(null);
            }

            res.setEncoding('utf8');

            res.on('data', (chunk) => {
                buffer += chunk;
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';

                for (const line of lines) {
                    const trimmed = line.trim();

                    if (trimmed.startsWith('data: ')) {
                        try {
                            const data = JSON.parse(trimmed.slice(6));
                            if (Array.isArray(data?.sources)) {
                                for (const src of data.sources) {
                                    if (!src?.url || seen.has(src.url)) continue;
                                    seen.add(src.url);

                                    const provName = src.provider?.name || data.provider?.name || 'Server';
                                    const rawQ = src.quality ? String(src.quality).trim() : 'Auto';
                                    const quality = /^\d+$/i.test(rawQ) ? `${rawQ}p` : rawQ;
                                    const type = src.type || (src.url.includes('.m3u8') ? 'hls' : 'mp4');

                                    allUrls.push({
                                        url: src.url,
                                        server: `Torrentio - ${provName}`,
                                        quality,
                                        type,
                                        headers: PLAYBACK_HEADERS,
                                    });
                                }
                            }
                        } catch { }

                        if (allUrls.length > 0) {
                            return done({
                                url: allUrls[0].url,
                                headers: allUrls[0].headers,
                                allUrls,
                            });
                        }
                    }
                }
            });

            res.on('end', () => {
                if (allUrls.length > 0) {
                    done({
                        url: allUrls[0].url,
                        headers: allUrls[0].headers,
                        allUrls,
                    });
                } else {
                    done(null);
                }
            });

            res.on('error', () => {
                done(allUrls.length ? { url: allUrls[0].url, headers: allUrls[0].headers, allUrls } : null);
            });
        });

        req.on('timeout', () => {
            done(allUrls.length ? { url: allUrls[0].url, headers: allUrls[0].headers, allUrls } : null);
        });

        req.on('error', () => {
            done(allUrls.length ? { url: allUrls[0].url, headers: allUrls[0].headers, allUrls } : null);
        });

        req.end();
    });
}