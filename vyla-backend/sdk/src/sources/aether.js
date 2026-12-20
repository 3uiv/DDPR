const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const HEADERS = {
    'User-Agent': UA,
    Origin: 'https://aether.st',
    Referer: 'https://aether.st/',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
};

const PLAYBACK_HEADERS = {
    'User-Agent': UA,
    Referer: 'https://aether.st/',
    Origin: 'https://aether.st',
};

function extractStreamUrls(data, target) {
    const urls = [];
    if (!data) return urls;

    if (Array.isArray(data.streams)) {
        for (const s of data.streams) {
            if (s?.url) {
                urls.push({
                    url: s.url,
                    name: `${target.name} (${s.name || s.language || 'Default'})`,
                    quality: s.quality || 'Auto',
                    type: s.type || (s.url.includes('.m3u8') ? 'hls' : 'mp4'),
                });
            }
        }
    }

    const singleUrl = data.directUrl || data.url || data.stream;
    if (typeof singleUrl === 'string' && /^https?:\/\//.test(singleUrl)) {
        urls.push({
            url: singleUrl,
            name: `${target.name}${data.server ? ` - ${data.server}` : ''}`,
            quality: data.quality || 'Auto',
            type: data.streamType || data.container || (singleUrl.includes('.m3u8') ? 'hls' : 'mp4'),
        });
    }

    return urls;
}

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;

    const endpoints = [
        { name: 'Meridian', url: isTv ? `https://meridian.raccoonunbutteredbagel.zip/show/${id}/${s}/${e}` : `https://meridian.raccoonunbutteredbagel.zip/movie/${id}` },
        { name: 'Rock', url: isTv ? `https://rock.raccoonunbutteredbagel.zip/tv/${id}/${s}/${e}` : `https://rock.raccoonunbutteredbagel.zip/movie/${id}` },
        { name: 'Shore', url: isTv ? `https://shore.raccoonunbutteredbagel.zip/show/${id}?s=${s}&e=${e}` : `https://shore.raccoonunbutteredbagel.zip/movie/${id}` },
        { name: 'Filler', url: isTv ? `https://filler.raccoonunbutteredbagel.zip/tv/${id}/${s}/${e}` : `https://filler.raccoonunbutteredbagel.zip/movie/${id}` },
        { name: 'Tiki', url: isTv ? `https://tiki.raccoonunbutteredbagel.zip/tv/${id}/${s}/${e}` : `https://tiki.raccoonunbutteredbagel.zip/movie/${id}` },
        { name: 'Link', url: isTv ? `https://link.raccoonunbutteredbagel.zip/tv/${id}/${s}/${e}` : `https://link.raccoonunbutteredbagel.zip/movie/${id}` },
        { name: 'VFast Rapid', url: isTv ? `https://vfast.raccoonunbutteredbagel.zip/tv/${id}/${s}/${e}?server=vRapid` : `https://vfast.raccoonunbutteredbagel.zip/movie/${id}?server=vRapid` },
        { name: 'VFast Blaze', url: isTv ? `https://vfast.raccoonunbutteredbagel.zip/tv/${id}/${s}/${e}?server=vBlaze` : `https://vfast.raccoonunbutteredbagel.zip/movie/${id}?server=vBlaze` },
    ];

    const responses = await Promise.allSettled(
        endpoints.map(async target => {
            const res = await fetch(target.url, { headers: HEADERS });
            if (!res.ok) return null;
            const data = await res.json();
            return { target, data };
        })
    );

    const allUrls = [];
    const seen = new Set();

    for (const res of responses) {
        if (res.status !== 'fulfilled' || !res.value?.data) continue;
        const { target, data } = res.value;
        const found = extractStreamUrls(data, target);

        for (const item of found) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            allUrls.push({
                url: item.url,
                server: `Aether - ${item.name}`,
                quality: item.quality || 'Auto',
                type: item.type || (item.url.includes('.m3u8') ? 'hls' : 'mp4'),
                headers: PLAYBACK_HEADERS,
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