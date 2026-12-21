// DDPRflix Worker: a small read-only proxy in front of TMDB.
// The TMDB token lives in a Worker secret (TMDB_TOKEN) and never reaches the browser.
const ALLOW = new RegExp(
  "^/(" +
    "trending/(all|movie|tv)/(day|week)" +
    "|(movie|tv)/(popular|top_rated|now_playing|upcoming|on_the_air|airing_today)" +
    "|(movie|tv)/\\d+(/(similar|recommendations|credits|videos))?" +
    "|tv/\\d+/season/\\d+" +
    "|discover/(movie|tv)" +
    "|search/(multi|movie|tv)" +
    "|genre/(movie|tv)/list" +
  ")$"
);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra },
  });

export default {
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method !== "GET") return json({ error: "GET only" }, 405);

    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "")
      return json({ ok: true, service: "ddprflix", token: Boolean(env.TMDB_TOKEN) });
    if (!url.pathname.startsWith("/tmdb/")) return json({ error: "Not found" }, 404);

    const path = url.pathname.slice(5); // "/tmdb" -> ""
    if (!ALLOW.test(path)) return json({ error: "Path not allowed" }, 403);
    if (!env.TMDB_TOKEN) return json({ error: "TMDB_TOKEN secret is not set" }, 500);

    const upstream = new URL("https://api.themoviedb.org/3" + path);
    for (const [k, v] of url.searchParams) if (k !== "api_key") upstream.searchParams.set(k, v);
    if (!upstream.searchParams.has("language")) upstream.searchParams.set("language", "en-US");
    upstream.searchParams.set("include_adult", "false");

    const cache = caches.default;
    const cacheKey = new Request(upstream.toString(), { method: "GET" });
    let res = await cache.match(cacheKey);
    if (!res) {
      const r = await fetch(upstream, {
        headers: { Authorization: "Bearer " + env.TMDB_TOKEN, Accept: "application/json" },
      });
      res = new Response(r.body, r);
      if (r.ok) {
        res.headers.set("Cache-Control", "public, max-age=3600");
        ctx.waitUntil(cache.put(cacheKey, res.clone()));
      }
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
    return out;
  },
};
