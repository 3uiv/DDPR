# @vyla-entertainment/sdk

[![npm version](https://img.shields.io/npm/v/@vyla-entertainment/sdk.svg)](https://www.npmjs.com/package/@vyla-entertainment/sdk)
[![License: CC BY-NC 4.0](https://img.shields.io/badge/License-CC_BY--NC_4.0-lightgrey.svg)](https://creativecommons.org/licenses/by-nc/4.0/)
[![Node.js Version](https://img.shields.io/badge/Node.js-20+-brightgreen.svg)](https://nodejs.org)
[![Documentation](https://img.shields.io/badge/Docs-vyla.cc%2Fsdk-blue)](https://vyla.cc/sdk)
[![GitLab Org](https://img.shields.io/badge/GitLab-vyla--entertainment-orange?logo=gitlab)](https://gitlab.com/vyla-entertainment)

The **Vyla SDK** (`@vyla-entertainment/sdk`) is a modular Node.js/TypeScript resolver package that aggregates 60+ upstream streaming providers, subtitle extractors, embed configurations, and media download handlers. It powers Vyla's desktop sidecar, mobile clients, and the self-hosted Stream API gateway.

---

## Installation

Install via npm, pnpm, or yarn:

```bash
# npm
npm install @vyla-entertainment/sdk

# pnpm
pnpm add @vyla-entertainment/sdk

# yarn
yarn add @vyla-entertainment/sdk
```

**Requirements:** Node.js 20.0.0 or higher (ES Modules).

---

## Quickstart

```javascript
import 'dotenv/config';
import VylaSDK from '@vyla-entertainment/sdk';

const sdk = new VylaSDK({
  tmdbApiKey: process.env.TMDB_API_KEY
});

try {
  const movieStream = await sdk.getStream('vidlink', 155);
  console.log('Stream Candidate URL:', movieStream.url);
  console.log('All candidate streams:', movieStream.allUrls);
  console.log('Required request headers:', movieStream.headers);
} catch (err) {
  console.error('Movie stream resolution failed:', err.message);
}

try {
  const tvStream = await sdk.getStream('vixsrc', 1396, 1, 1);
  console.log('TV Episode stream URL:', tvStream.url);
} catch (err) {
  console.error('TV stream resolution failed:', err.message);
}

const subtitles = await sdk.getSubtitles(155);
console.log(`Found ${subtitles.length} subtitle tracks:`, subtitles.map(s => s.language));
```

---

## Core Capabilities

| Method / Export | Description |
|---|---|
| `sdk.getStream(source, tmdbId, season?, episode?)` | Resolves primary playback URL, fallback URLs, and headers for movies or TV episodes. |
| `sdk.getSources(onlyActive?)` | Returns the list of registered provider configs, including `.dedicated` flags. |
| `sdk.probeSource(source, tmdbId, season?, episode?)` | Fast health-check query that measures latency and stream availability without full payload extraction. |
| `sdk.getSubtitles(tmdbId, season?, episode?)` | Extracts multi-language `.vtt` and `.srt` subtitle tracks. |
| `sdk.getDownloadSources(onlyActive?)` | Returns the list of registered download-capable provider configs. |
| `sdk.getDownload(source, tmdbId, season?, episode?, clientIP?)` | Retrieves direct media downloads from a single download source. |
| `sdk.getDownloads(tmdbId, season?, episode?, options?)` | Retrieves direct media download links across configured download sources. |
| `sdk.getEmbeds(options?)` | Returns embed player configs, optionally filtered by `{ ads: true \| false }`. |
| `sdk.getEmbedUrl(key, tmdbId, season?, episode?)` | Builds a resolved embed player URL for a given embed key. |
| `sdk.getEmbedUrls(tmdbId, season?, episode?, options?)` | Builds resolved embed player URLs for all matching embeds. |
| `DEDICATED_SOURCES` | Exported array of single-host streaming providers. |
| `AGGREGATOR_SOURCES` | Exported array of multi-host crawler aggregators. |
| `DOWNLOADS` / `DOWNLOAD_MAP` | Exported download provider configs backed by `SOURCES`. |
| `EMBEDS` / `EMBED_MAP` | Embed player URL templates pre-tagged with advertising indicators (`ads: false`). |

---

## Contributing a New Provider Scraper

We welcome community contributions for new streaming providers! To author a scraper:

1. Clone the repository: `git clone https://gitlab.com/vyla-entertainment/sdk.git`
2. Create a new provider module in `src/sources/mysource.js` implementing:
   ```javascript
   export default async function mysource(tmdbId, season, episode) {
     return {
       url: 'https://...',
       allUrls: ['https://...'],
       headers: { Referer: 'https://...' },
       subtitles: []
     };
   }
   ```
3. Register the provider in `src/config.js`.
4. Run tests: `npm test`
5. Open a Merge Request on [GitLab](https://gitlab.com/vyla-entertainment/sdk).

Full contributor guide: [https://vyla.cc/sdk/vyla-sdk/contributing](https://vyla.cc/sdk/vyla-sdk/contributing)

---

## Authors &amp; Credits

- **Vyla Entertainment**: [@alwaysmesmerizingyou](https://gitlab.com/alwaysmesmerizingyou)
- **Core Contributor**: [@GavinGoGaming](https://github.com/GavinGoGaming)
- **Full Credits &amp; Acknowledgments**: [https://vyla.cc/misc/project/credit](https://vyla.cc/misc/project/credit)

---

## DMCA &amp; Source Removal Requests

If you are a content owner or provider operator and wish to have a source removed, please refer to our [DMCA Removal Policy](https://vyla.cc/misc/project/DMCA). Vyla is a non-profit hobby and educational project, and we promptly honor all takedown and source removal requests.

---

## License

Licensed under the **Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)** license.
