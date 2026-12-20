import { getTmdbInfo, resolveImdbId, resolveTmdbKey } from "../utils/helpers.js"

const USING_FLARE = false;

function fetchCloudflare(sdk, url, options) {
    return fetch(url, options)
        .then(res => res.text())
        .then(text => ({
            status: 'ok',
            solution: {
                response: text
            }
        }))
        .catch(err => {
            console.error("Error in stubFetchCloudflare:", err);
            return { status: 'error', error: err.message };
        });
}

const BASE = "https://play.xpass.top"

const XPASS_HEADERS = {
    accept: "*/*",
    "accept-language": "en-US,en;q=0.9",
    "cache-control": "no-cache",
    pragma: "no-cache",
    priority: "u=1, i",
    "sec-ch-ua": '"Chromium";v="148", "Brave";v="148", "Not/A)Brand";v="99"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "sec-gpc": "1",
    "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.7378.102 Safari/537.36",
    Origin: "https://play.xpass.top",
    Referrer: "https://play.xpass.top/",
    Cookie:
        "auth_token=de21073d24bca9b50f189b402ac870734cf945f2085cb7e1a4fc453fcfe4f57e"
}

const BUILD_ID = "spv3-build-1787821613-50e5fc97c9dce367";

function b64urlToBytes(str) {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, "=");
    return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function deriveKey(pathname, token) {
    const [, hash] = token.split(".");
    if (!pathname.startsWith("/data/") || !/^[0-9a-f]{64}$/.test(hash ?? "")) {
        throw new Error("invalid playback context");
    }
    const input = `spv3-data-response|${BUILD_ID}|${pathname}|${token}`;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["decrypt"]);
}

async function decryptResponse(dataUrl, response) {
    const text = response;
    const url = new URL(dataUrl, "https://data.invalid");
    const token = url.searchParams.get("token");
    if (!text || !token) throw new Error("encrypted response is incomplete");

    const bytes = b64urlToBytes(text);
    if (bytes.length < 28) throw new Error("encrypted response is invalid");

    const key = await deriveKey(url.pathname, token);
    const iv = bytes.slice(0, 12);
    const data = bytes.slice(12);

    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    return JSON.parse(new TextDecoder().decode(plain));
}

async function fetchSources(sdk, type, id, season, episode, headers, imdbId) {
    const url =
        type === "tv"
            ? `${BASE}/e/tv/${id}/${season}/${episode}?autostart=true`
            : `${BASE}/e/movie/${id}?autostart=true`

        const res = await fetchCloudflare(sdk, url, { headers })
        if (!res || !res.status === 'ok') {
            console.log(res);
            throw new Error(`Sources fetch failed`);
        }
        const text = await res.solution.response
        const dataUrlMatch = text.match(/var\s+dataUrl\s*=\s*["']([^"']+)["']/)
        if (!dataUrlMatch) {
            console.log("Failed to find dataUrl in response: " + text)
            throw new Error("Failed to extract dataUrl")
        }
        const dataUrl = dataUrlMatch[1];
        const response = await fetchCloudflare(sdk, BASE + dataUrl, { headers })
        if (!response || !response.status === 'ok') {
            console.log(response);
            throw new Error(`Sources fetch failed`);
        }
        const decrypted = await decryptResponse(dataUrl, USING_FLARE ? response.solution.response.split(`<pre style="word-wrap: break-word; white-space: pre-wrap;">`)[1].split("</pre>")[0] : response.solution.response)
        const sources = decrypted || []
        return sources
}

async function resolveStream(sdk, sourceId, sources, headers) {
    const source = sources.find(s => s.id === sourceId)
    if (!source) throw new Error(`Source ID not found: ${sourceId}`)
    if (!source.url) throw new Error(`Source ${sourceId} has no URL`)

    const mdataRes = await fetchCloudflare(sdk, `${BASE}${source.url}`, { headers })
    if (!mdataRes || !mdataRes.status === 'ok') throw new Error(`mdata fetch failed`)
    const mdata = JSON.parse(USING_FLARE ? mdataRes.solution.response.split("<pre>")[1].split("</pre>")[0] : mdataRes.solution.response);

    return mdata.playlist[0].sources.map(s => ({
        file: s.file,
        type: s.type,
        headers: {
            'Referer': XPASS_HEADERS.Referrer,
            'Origin': XPASS_HEADERS.Origin,
        },
        server: `XPass - ${source.name || 'Server'}`,
        quality: s.label || 'Auto',
    }))
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const imdbId = await resolveImdbId(id, isTv, apiKey);

    if (USING_FLARE && !sdk.flareSolverrUrl) return null;
    const headers = {
        ...XPASS_HEADERS,
        referer: `${BASE}/e/${(isTv ? 'tv' : 'movie')}/${id}?autostart=true`
    }

    try {
        const sources = await fetchSources(sdk, isTv ? "tv" : "movie", id, s, e, headers, imdbId);

        if (!sources || !sources.length) return null;

        const allUrls = await Promise.all(sources.map(async (source) => {
            try {
                const streamUrls = await resolveStream(sdk, source.id, sources, headers);
                return streamUrls.map(s => ({
                    url: s.file,
                    headers: s.headers,
                    quality: s.quality,
                    type: s.type,
                    server: s.server,
                }));
            } catch (err) {
                console.error(`Failed to resolve stream for source ${source.id}:`, err);
                return [];
            }
        }));

        const flattenedUrls = allUrls.flat().filter(a => a.url !== '/video/error');
        if (!flattenedUrls.length) return null;

        return { allUrls: flattenedUrls };
    }
    catch (err) {
        console.error("Error fetching from XPass:", err);
        return null;
    }


    /*const type = searchParams.get("type")
    const id = searchParams.get("id")
    const season = searchParams.get("season")
    const episode = searchParams.get("episode")
    const sourceId = searchParams.get("source")


    if (!type || !id) {
        return Response.json(
        { error: "Missing required params: type, id" },
        { status: 400 }
        )
    }
    if (type === "tv" && (!season || !episode)) {
        return Response.json(
        { error: "TV requires season and episode params" },
        { status: 400 }
        )
    }


    try {
        const sources = await fetchSources(
        type,
        id,
        season,
        episode,
        headers,
        imdbId
        )

        if (!sourceId) {
        return Response.json({ sources })
        }

        const stream = await resolveStream(sourceId, sources, headers)
        return Response.json(stream)
    } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown error"
        return Response.json({ error: message }, { status: 500 })
    }*/
}
