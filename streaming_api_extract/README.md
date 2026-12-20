@vyla-entertainment/sdk
The Vyla SDK (@vyla-entertainment/sdk) is a modular Node.js/TypeScript media package that connects to authorized streaming origins, subtitle tracks, and player configurations. It powers Vyla's desktop app, mobile clients, and the self-hosted Stream API gateway for owned, licensed, or public-domain media.
Installation
Install via npm, pnpm, or yarn:
# npm
npm install @vyla-entertainment/sdk

# pnpm
pnpm add @vyla-entertainment/sdk

# yarn
yarn add @vyla-entertainment/sdk
Requirements: Node.js 20.0.0 or higher (ES Modules).
Quickstart
import 'dotenv/config';
import VylaSDK from '@vyla-entertainment/sdk';

// Initialize the SDK with your authorized media catalog and optional TMDB API key
const sdk = new VylaSDK({
  tmdbApiKey: process.env.TMDB_API_KEY,
  cdnBaseUrl: process.env.CDN_BASE_URL
});

// 1. Resolve an authorized movie stream
try {
  const movieStream = await sdk.getStream('primary-cdn', 'bbb-movie'); // Big Buck Bunny (Open Movie)
  console.log('Stream Manifest URL:', movieStream.url);
  console.log('Fallback streams:', movieStream.allUrls);
} catch (err) {
  console.error('Movie stream resolution failed:', err.message);
}

// 2. Resolve an authorized TV show episode
try {
  const tvStream = await sdk.getStream('primary-cdn', 'series-101', 1, 1);
  console.log('TV Episode stream URL:', tvStream.url);
} catch (err) {
  console.error('TV stream resolution failed:', err.message);
}

// 3. Fetch subtitle tracks
const subtitles = await sdk.getSubtitles('bbb-movie');
console.log(`Found ${subtitles.length} subtitle tracks:`, subtitles.map(s => s.language));
Core Capabilities
Method / Export	Description
sdk.getStream(origin, mediaId, season?, episode?)	Resolves primary playback URL and fallback CDN URLs for authorized movies or TV episodes.
sdk.getSources(onlyActive?)	Returns the list of configured storage origins and CDN regions.
sdk.probeSource(origin, mediaId, season?, episode?)	Fast health-check query that measures latency and stream availability.
sdk.getSubtitles(mediaId, season?, episode?)	Fetches multi-language .vtt and .srt subtitle tracks hosted for the title.
sdk.getPlayerConfig(mediaId, season?, episode?)	Returns playback configuration options for your web or mobile video player.
PRIMARY_ORIGINS	Exported array of primary cloud storage and CDN origins.
BACKUP_CDNS	Exported array of fallback CDN regions.
Contributing a New Storage Adapter
We welcome community contributions for new cloud storage and CDN adapters! To author an adapter:
Clone the repository: git clone [https://gitlab.com/vyla-entertainment/sdk.git](https://gitlab.com/vyla-entertainment/sdk.git)
Create a new adapter module in src/origins/myorigin.js implementing:
export default async function myorigin(mediaId, season, episode) {
  // Fetch authorized manifest URLs from your configured storage or CDN
  return {
    url: 'https://your-cdn.example.com/master.m3u8',
    allUrls: ['https://backup-cdn.example.com/master.m3u8'],
    subtitles: []
  };
}
Register the adapter in src/config.js.
Run tests: npm test
Open a Merge Request on GitLab.
Full contributor guide: https://vyla.cc/sdk/vyla-sdk/contributing
Authors & Credits
Vyla Entertainment: @alwaysmesmerizingyou
Core Contributor: @GavinGoGaming
Full Credits & Acknowledgments: https://vyla.cc/misc/project/credit
Content & Removal Requests
If you are a content owner and wish to have a title removed from a hosted catalog, please refer to our Removal Policy. Vyla is a non-profit educational project and promptly honors all content removal requests.
License
Licensed under the Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0) license.