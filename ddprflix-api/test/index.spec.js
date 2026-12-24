import { describe, it, expect, vi, afterEach } from "vitest";
import worker from "../src";

const SECRET = "test-stream-proxy-secret";

function b64urlBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function b64url(value) {
  return b64urlBytes(new TextEncoder().encode(value));
}

async function signedProxyUrl(target, headers = {}) {
  const expiry = String(Math.floor(Date.now() / 1000) + 300);
  const normalized = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const payload = Object.keys(normalized).length ? b64url(JSON.stringify(normalized)) : "";
  const message = payload ? `${expiry}\n${target}\n${payload}` : `${expiry}\n${target}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = b64urlBytes(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message))));
  const url = new URL("https://worker.test/stream-proxy");
  url.searchParams.set("url", target);
  url.searchParams.set("exp", expiry);
  if (payload) url.searchParams.set("h", payload);
  url.searchParams.set("sig", signature);
  return url;
}

afterEach(() => vi.unstubAllGlobals());

describe("DDPRflix signed stream proxy", () => {
  it("forwards signed provider headers and preserves them on nested HLS playlists", async () => {
    const target = "https://lightspeed.st/hls/test/master.m3u8";
    const providerHeaders = { Referer: "https://cyneva.space/", Origin: "https://cyneva.space/" };
    const fetchMock = vi.fn(async (_url, init) => {
      expect(init.headers.get("referer")).toBe(providerHeaders.Referer);
      expect(init.headers.get("origin")).toBe(providerHeaders.Origin);
      return new Response("#EXTM3U\nchild.m3u8", {
        status: 200,
        headers: { "content-type": "application/vnd.apple.mpegurl" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const requestUrl = await signedProxyUrl(target, providerHeaders);
    const response = await worker.fetch(new Request(requestUrl), { STREAM_PROXY_SECRET: SECRET });

    expect(response.status).toBe(200);
    const playlist = await response.text();
    expect(playlist).toContain("stream-proxy");
    expect(playlist).toContain("h=");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("forwards upstream 404 status and exposes safe upstream diagnostics", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("removed", {
      status: 404,
      headers: { "content-type": "text/plain" },
    })));
    const requestUrl = await signedProxyUrl("https://lightspeed.st/hls/test/master.m3u8");
    const response = await worker.fetch(new Request(requestUrl), { STREAM_PROXY_SECRET: SECRET });

    expect(response.status).toBe(404);
    expect(response.headers.get("x-ddpr-proxy-upstream-status")).toBe("404");
    expect(response.headers.get("x-ddpr-proxy-upstream-host")).toBe("lightspeed.st");
    expect(await response.text()).toBe("removed");
  });

  it("rejects tampered provider headers", async () => {
    const requestUrl = await signedProxyUrl("https://lightspeed.st/hls/test/master.m3u8", {
      Referer: "https://cyneva.space/",
    });
    requestUrl.searchParams.set("h", b64url(JSON.stringify({ referer: "https://attacker.example/" })));
    const response = await worker.fetch(new Request(requestUrl), { STREAM_PROXY_SECRET: SECRET });

    expect(response.status).toBe(403);
  });
});
