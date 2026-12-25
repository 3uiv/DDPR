DDPR player hotfix

Replace ONLY the root index.html in your DDPR repository with the index.html in this ZIP.
Do not replace ddprflix-api/src/index.js for this hotfix; the Cloudflare Worker secret and current Worker deployment can stay as they are.

Then commit and push the change with GitHub Desktop and wait for the frontend host to redeploy.

What this corrects:
- Removes the previous direct-stream error listener before clearing/restarting the video element.
- Prevents clearing a failed direct URL from triggering a stale error handler during the proxy fallback.
- Installs the media error handler before assigning the next stream URL.

Validation: JavaScript syntax checks passed. This hotfix has not yet been tested against the live DDPR site or provider streams.
