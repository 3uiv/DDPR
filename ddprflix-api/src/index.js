// DDPRflix playback API + signed stream proxy.
// Direct stream URLs remain the default. The player uses proxyUrl only after a
// direct-playback failure. Set STREAM_PROXY_SECRET as a Cloudflare Worker secret.

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range, If-Range",
  "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range",
};
const PROXY_PATH = "/stream-proxy";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}
function normalizeBaseUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString().replace(/\/+$/, "");
  } catch { return null; }
}
function isSafeTarget(value) {
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:")) return false;
    return true;
  } catch { return false; }
}
const enc = (s) => new TextEncoder().encode(s);
function b64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function hmac(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc(message))));
}
const PROXY_HEADER_NAMES = new Set(["referer", "origin", "user-agent", "accept", "accept-language"]);
function normalizeProxyHeaders(input = {}) {
  const result = {};
  for (const [name, value] of Object.entries(input || {}).sort(([a], [b]) => a.localeCompare(b))) {
    const key = name.toLowerCase();
    if (PROXY_HEADER_NAMES.has(key) && typeof value === "string" && value.length <= 1000) result[key] = value;
  }
  return result;
}
function encodeProxyHeaders(headers) {
  const bytes = new TextEncoder().encode(JSON.stringify(normalizeProxyHeaders(headers)));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return b64url(bytes);
}
function decodeProxyHeaders(value) {
  if (!value) return {};
  if (value.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    return normalizeProxyHeaders(JSON.parse(new TextDecoder().decode(bytes)));
  } catch { return null; }
}
async function makeProxyUrl(target, requestUrl, secret, headers = {}, expiry = Math.floor(Date.now()/1000) + 1800) {
  if (!secret || !isSafeTarget(target)) return null;
  const normalized = normalizeProxyHeaders(headers);
  const headerPayload = Object.keys(normalized).length ? encodeProxyHeaders(normalized) : "";
  const signature = await hmac(secret, headerPayload ? `${expiry}\n${target}\n${headerPayload}` : `${expiry}\n${target}`);
  const out = new URL(PROXY_PATH, requestUrl);
  out.searchParams.set("url", target);
  out.searchParams.set("exp", String(expiry));
  if (headerPayload) out.searchParams.set("h", headerPayload);
  out.searchParams.set("sig", signature);
  return out.toString();
}
async function validSignature(target, expiry, signature, secret, headerPayload = "") {
  if (!secret || !/^\d{10}$/.test(expiry) || Number(expiry) < Math.floor(Date.now()/1000) || Number(expiry) > Math.floor(Date.now()/1000) + 3600 || !isSafeTarget(target)) return false;
  const expected = await hmac(secret, headerPayload ? `${expiry}\n${target}\n${headerPayload}` : `${expiry}\n${target}`);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i=0;i<expected.length;i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
async function proxyFetch(request, env) {
  const incoming = new URL(request.url);
  const target = incoming.searchParams.get("url") || "";
  const expiry = incoming.searchParams.get("exp") || "";
  const signature = incoming.searchParams.get("sig") || "";
  const headerPayload = incoming.searchParams.get("h") || "";
  const proxyHeaders = decodeProxyHeaders(headerPayload);
  if (proxyHeaders === null || !await validSignature(target, expiry, signature, env.STREAM_PROXY_SECRET, headerPayload)) return json({ error: "Invalid or expired stream proxy URL" }, 403);

  const headers = new Headers(proxyHeaders);
  for (const name of ["range", "if-range", "accept", "user-agent"]) {
    const value = request.headers.get(name);
    if (value && !headers.has(name)) headers.set(name, value);
  }
  let upstream;
  try {
    upstream = await fetch(target, { method: request.method === "HEAD" ? "HEAD" : "GET", headers, redirect: "follow", signal: AbortSignal.timeout(25000) });
  } catch (error) {
    return new Response(`Upstream stream request failed: ${error?.message || "network error"}`, { status: 502, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
  }

  const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
  const finalUrl = upstream.url || target;
  const isPlaylist = contentType.includes("mpegurl") || /\.m3u8(?:$|[?#])/i.test(finalUrl);
  const responseHeaders = new Headers();
  responseHeaders.set("X-DDPR-Proxy-Upstream-Status", String(upstream.status));
  try { responseHeaders.set("X-DDPR-Proxy-Upstream-Host", new URL(finalUrl).hostname); } catch {}
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control", "last-modified", "etag"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  for (const [k,v] of Object.entries(HEADERS)) responseHeaders.set(k, v);

  if (isPlaylist && upstream.ok && request.method !== "HEAD") {
    let playlist = await upstream.text();
    const rewrite = async (raw) => {
      const absolute = new URL(raw, finalUrl).toString();
      return await makeProxyUrl(absolute, request.url, env.STREAM_PROXY_SECRET, proxyHeaders) || absolute;
    };
    const lines = playlist.split(/\r?\n/);
    const rewritten = [];
    for (let line of lines) {
      const trimmed = line.trim();
      if (!trimmed) { rewritten.push(line); continue; }
      if (trimmed.startsWith("#")) {
        const matches = [...trimmed.matchAll(/URI="([^"]+)"/g)];
        for (const match of matches) {
          const proxied = await rewrite(match[1]);
          line = line.replace(`URI="${match[1]}"`, `URI="${proxied}"`);
        }
        rewritten.push(line);
      } else {
        rewritten.push(await rewrite(trimmed));
      }
    }
    responseHeaders.set("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
    responseHeaders.delete("Content-Length");
    return new Response(rewritten.join("\n"), { status: upstream.status, headers: responseHeaders });
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
    if (url.pathname === PROXY_PATH) {
      if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "GET or HEAD required" }, 405);
      return proxyFetch(request, env);
    }
    if (url.pathname === "/" && request.method === "GET") return json({ name: "DDPRflix API", status: "online", version: "1.5.0" });
    if (url.pathname === "/health" && request.method === "GET") return json({ status: "healthy", service: "ddprflix-api", vylaConfigured: Boolean(normalizeBaseUrl(env.VYLA_WORKER_URL)), proxyConfigured: Boolean(env.STREAM_PROXY_SECRET) });
    if ((url.pathname === "/provider-report" && request.method === "POST") || (url.pathname === "/diagnostics/providers" && request.method === "GET")) {
      const base = normalizeBaseUrl(env.VYLA_WORKER_URL);
      if (!base) return json({ error: "VYLA_WORKER_URL is not configured." }, 503);
      let body;
      if (request.method === "POST") {
        try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
        if (!body || typeof body.sourceKey !== "string" || !["playback-success", "playback-failure"].includes(body.outcome)) return json({ error: "Invalid provider playback report." }, 400);
      }
      try {
        const upstream = await fetch(`${base}${url.pathname}`, {
          method: request.method,
          headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(8000)
        });
        return json(await upstream.json(), upstream.status);
      } catch (error) { return json({ error: "Could not reach Vyla diagnostics", details: error?.message || "Network request failed" }, 503); }
    }
    if (url.pathname === "/embeds" && request.method === "GET") {
      const base = normalizeBaseUrl(env.VYLA_WORKER_URL);
      if (!base) return json({ error: "VYLA_WORKER_URL is not configured." }, 503);
      const target = new URL(`${base}/embeds`);
      for (const key of ["tmdbId", "type", "season", "episode"]) {
        const value = url.searchParams.get(key);
        if (value !== null) target.searchParams.set(key, value);
      }
      try {
        const upstream = await fetch(target.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
        return json(await upstream.json(), upstream.status);
      } catch (error) { return json({ error: "Could not load embed providers", details: error?.message || "Network request failed" }, 503); }
    }
    if (url.pathname === "/sources" && request.method === "GET") {
      const base = normalizeBaseUrl(env.VYLA_WORKER_URL);
      if (!base) return json({ error: "VYLA_WORKER_URL is not configured." }, 503);
      try {
        const upstream = await fetch(`${base}/sources`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
        return json(await upstream.json(), upstream.status);
      } catch (error) { return json({ error: "Could not load playback sources", details: error?.message || "Network request failed" }, 503); }
    }
    if (url.pathname !== "/playback") return json({ error: "Endpoint not found" }, 404);
    if (request.method !== "GET" && request.method !== "POST") return json({ error: "GET or POST required" }, 405);

    let body = {};
    if (request.method === "POST") { try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); } }
    const tmdbId = String(body.tmdbId ?? url.searchParams.get("tmdbId") ?? "").trim();
    const type = String(body.type ?? url.searchParams.get("type") ?? "").trim().toLowerCase();
    const seasonRaw = body.season ?? url.searchParams.get("season");
    const episodeRaw = body.episode ?? url.searchParams.get("episode");
    const season = seasonRaw == null || seasonRaw === "" ? null : Number(seasonRaw);
    const episode = episodeRaw == null || episodeRaw === "" ? null : Number(episodeRaw);
    if (!/^\d+$/.test(tmdbId) || !["movie", "tv"].includes(type)) return json({ error: "Provide a numeric tmdbId and type 'movie' or 'tv'." }, 400);
    if (type === "tv" && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1)) return json({ error: "TV playback requires valid season and episode numbers." }, 400);

    const base = normalizeBaseUrl(env.VYLA_WORKER_URL);
    if (!base) return json({ error: "VYLA_WORKER_URL is not configured. Set it in the ddprflix-api Worker settings." }, 503);
    const resolveType = type === "tv" ? "series" : "movie";
    const target = new URL(`${base}/resolve/${resolveType}/${encodeURIComponent(tmdbId)}`);
    const sourceKey = String(body.source ?? url.searchParams.get("source") ?? "").trim();
    const excludedSources = String(body.exclude ?? url.searchParams.get("exclude") ?? "").trim();
    if (sourceKey) target.searchParams.set("source", sourceKey);
    if (excludedSources) target.searchParams.set("exclude", excludedSources);
    if (season !== null) target.searchParams.set("season", String(season));
    if (episode !== null) target.searchParams.set("episode", String(episode));
    let upstream;
    try { upstream = await fetch(target.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) }); }
    catch (error) { return json({ error: "Could not reach Vyla backend", details: error?.message || "Network request failed", backend: base }, 503); }
    let data;
    try { data = await upstream.json(); } catch { return json({ error: "Vyla backend returned a non-JSON response", upstreamStatus: upstream.status }, 502); }
    if (!upstream.ok) return json({ error: "Vyla resolution failed", details: data?.error || `Backend returned HTTP ${upstream.status}`, upstreamStatus: upstream.status }, 502);
    if (typeof data?.url !== "string" || !/^https?:\/\//i.test(data.url)) return json({ error: "Vyla backend did not return a valid stream URL." }, 502);

    const proxyUrl = await makeProxyUrl(data.url, request.url, env.STREAM_PROXY_SECRET, data.headers || {});
    return json({ success: true, source: {
      url: data.url,
      proxyUrl,
      type: data.type || "hls",
      server: data.source || data.server || null,
      sourceKey: data.sourceKey || null,
      sourcesRemaining: Number.isFinite(data.sourcesRemaining) ? data.sourcesRemaining : null,
      quality: data.quality || null,
      allUrls: Array.isArray(data.allUrls) ? data.allUrls : [],
    } });
  },
};
