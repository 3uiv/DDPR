const VYLA_BACKEND_URL = `https://${process.env.VYLA_BACKEND_URL.replace('https://', '')}`; // Strip https if needed, but keep as is below

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    // 1. Handle Streaming Endpoints (/movie, /tv, /api)
    if (url.pathname.startsWith('/movie') || url.pathname.startsWith('/tv') || url.pathname.startsWith('/api')) {
      // Build target URL using the VYLA_BACKEND_URL env var
      const targetUrl = new URL(url.pathname, env.VYLA_BACKEND_URL);
      
      // Forward headers (critical for SSE and HLS)
      const headers = {};
      for (const [key, value] of request.headers) {
        if (key !== 'host') {
          headers[key] = value;
        }
      }
      
      // Inject TMDB Bearer Token
      headers['Authorization'] = `Bearer ${env.TMDB_API_KEY}`;

      const response = await fetch(`${targetUrl.origin}${targetUrl.pathname}${targetUrl.search}`, {
        headers,
        method: request.method
      });

      // Pass through status and headers (critical for SSE)
      const newHeaders = new Headers();
      for (const [key, value] of response.headers) {
        if (key.toLowerCase() === 'transfer-encoding') continue;
        newHeaders.set(key, value);
      }

      return new Response(response.body, {
        status: response.status,
        headers: newHeaders
      });
    }

    // 2. Handle Health Check
    if (url.pathname === '/health' || url.pathname === '/api/health') {
      return Response.json({ ok: true, status: 'ok', note: 'Vyla via DDPR Worker' });
    }

    // 3. Fallback
    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
};