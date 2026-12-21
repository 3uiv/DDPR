// Trigger Cloudflare deployment
// DDPRflix playback API (Cloudflare Worker)
// The Vyla service is a separate Node.js service. Configure VYLA_WORKER_URL
// as a Worker variable with its base URL; do not use process.env here.

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

function normalizeBaseUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });

    if (url.pathname === "/" && request.method === "GET") {
      return json({ name: "DDPRflix API", status: "online", version: "1.4.0" });
    }
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ status: "healthy", service: "ddprflix-api", vylaConfigured: Boolean(normalizeBaseUrl(env.VYLA_WORKER_URL)) });
    }
    if (url.pathname === "/sources" && request.method === "GET") {
      const base = normalizeBaseUrl(env.VYLA_WORKER_URL);
      if (!base) return json({ error: "VYLA_WORKER_URL is not configured." }, 503);
      try {
        const upstream = await fetch(`${base}/sources`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
        const data = await upstream.json();
        return json(data, upstream.status);
      } catch (error) {
        return json({ error: "Could not load playback sources", details: error?.message || "Network request failed" }, 503);
      }
    }
    if (url.pathname !== "/playback") return json({ error: "Endpoint not found" }, 404);
    if (request.method !== "GET" && request.method !== "POST") return json({ error: "GET or POST required" }, 405);

    let body = {};
    if (request.method === "POST") {
      try { body = await request.json(); }
      catch { return json({ error: "Invalid JSON body" }, 400); }
    }

    const tmdbId = String(body.tmdbId ?? url.searchParams.get("tmdbId") ?? "").trim();
    const type = String(body.type ?? url.searchParams.get("type") ?? "").trim().toLowerCase();
    const seasonRaw = body.season ?? url.searchParams.get("season");
    const episodeRaw = body.episode ?? url.searchParams.get("episode");
    const season = seasonRaw == null || seasonRaw === "" ? null : Number(seasonRaw);
    const episode = episodeRaw == null || episodeRaw === "" ? null : Number(episodeRaw);

    if (!/^\d+$/.test(tmdbId) || !["movie", "tv"].includes(type)) {
      return json({ error: "Provide a numeric tmdbId and type 'movie' or 'tv'." }, 400);
    }
    if (type === "tv" && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1)) {
      return json({ error: "TV playback requires valid season and episode numbers." }, 400);
    }

    const base = normalizeBaseUrl(env.VYLA_WORKER_URL);
    if (!base) {
      return json({ error: "VYLA_WORKER_URL is not configured. Set it in the ddprflix-api Worker settings." }, 503);
    }

    // Vyla's Node service exposes /resolve/:type/:id and accepts season/episode
    // as query parameters. Its service type is 'series' for TV episodes.
    const resolveType = type === "tv" ? "series" : "movie";
    const target = new URL(`${base}/resolve/${resolveType}/${encodeURIComponent(tmdbId)}`);
    const sourceKey = String(body.source ?? url.searchParams.get("source") ?? "").trim();
    if (sourceKey) target.searchParams.set("source", sourceKey);
    if (season !== null) target.searchParams.set("season", String(season));
    if (episode !== null) target.searchParams.set("episode", String(episode));

    let upstream;
    try {
      upstream = await fetch(target.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      return json({ error: "Could not reach Vyla backend", details: error?.message || "Network request failed", backend: base }, 503);
    }

    let data;
    try { data = await upstream.json(); }
    catch { return json({ error: "Vyla backend returned a non-JSON response", upstreamStatus: upstream.status }, 502); }

    if (!upstream.ok) {
      return json({
        error: "Vyla resolution failed",
        details: data?.error || `Backend returned HTTP ${upstream.status}`,
        upstreamStatus: upstream.status,
      }, 502);
    }
    if (typeof data?.url !== "string" || !/^https?:\/\//i.test(data.url)) {
      return json({ error: "Vyla backend did not return a valid stream URL." }, 502);
    }

    return json({ success: true, source: {
      url: data.url,
      type: data.type || "hls",
      server: data.source || data.server || null,
      quality: data.quality || null,
      allUrls: Array.isArray(data.allUrls) ? data.allUrls : [],
    } });
  },
};
