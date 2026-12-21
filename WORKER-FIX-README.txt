DDPR Cloudflare Worker media-header fix

Replace this file in your DDPR repository:
  ddprflix-api/src/index.js

Then commit and push using GitHub Desktop. Cloudflare should deploy the Worker from main.
Keep the STREAM_PROXY_SECRET secret configured in Cloudflare; do not put it in GitHub.

What this fixes:
The proxy was overwriting upstream media Content-Type headers with application/json.
That can prevent HLS.js/browser playback from correctly handling video/audio segments.
This version preserves the upstream media Content-Type and adds CORS/diagnostic headers separately.

After deployment, test playback again. If it still fails, the response's X-DDPR-Proxy-Status
header and browser console/network error will help identify the next issue.
