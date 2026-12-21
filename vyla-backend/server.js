import express from 'express';
import cors from 'cors';
import VylaSDK from './sdk/src/sdk.js';
import { lookup } from 'node:dns/promises';

const app = express();
app.use(cors());
app.use(express.json());

// Configuration
const CONFIG = {
    tmdbApiKey: process.env.TMDB_API_KEY || '',
    penguManifest: process.env.PENGU_MANIFEST || '',
    febboxUiToken: process.env.FEBBOX_UI_TOKEN || '',
    flareSolverrUrl: process.env.FLARESOLVERR_URL || ''
};

let sdk;

async function initSDK() {
    try {
        console.log('Initializing Vyla SDK...');
        sdk = new VylaSDK(CONFIG);
        console.log('Vyla SDK Ready.');
    } catch (error) {
        console.error('Failed to initialize SDK:', error);
    }
}

// Endpoint to resolve a TMDB ID into a stream URL
app.get('/resolve/:type/:id', async (req, res) => {
    if (!sdk) {
        return res.status(503).json({ error: 'SDK not ready' });
    }

    const { type, id } = req.params;
    // Season and episode are sent as query parameters by the DDPRflix API.
    // Accept the older path format too, for compatibility with existing clients.
    let season = req.query.season == null ? null : Number.parseInt(req.query.season, 10);
    let episode = req.query.episode == null ? null : Number.parseInt(req.query.episode, 10);

    if (type === 'series' && id.includes('/')) {
        const parts = id.split('/');
        const sIndex = parts.indexOf('season');
        const eIndex = parts.indexOf('episode');
        if (sIndex !== -1 && eIndex !== -1) {
            season = Number.parseInt(parts[sIndex + 1], 10);
            episode = Number.parseInt(parts[eIndex + 1], 10);
        }
    }

    try {
        console.log(`Resolving stream for ${type} ID: ${id}`);
        
        // Call the core method
        const sourceKey = String(req.query.source || DEFAULT_SOURCE).trim();
        const streams = await sdk.getStream(sourceKey, id, season, episode);
        
        if (!streams || !streams.url) {
            return res.status(404).json({ error: 'No streams found' });
        }

        // Reject dead provider/CDN hostnames before sending a URL to the browser.
        // If the source exposes alternate qualities/URLs, choose the first resolvable one.
        const candidates = Array.isArray(streams.allUrls) && streams.allUrls.length
            ? streams.allUrls
            : [streams];
        let selected = null;
        for (const candidate of candidates) {
            if (!candidate?.url) continue;
            try {
                const parsed = new URL(candidate.url);
                if (!['http:', 'https:'].includes(parsed.protocol) || candidate.type === 'dash') continue;
                await lookup(parsed.hostname);
                selected = candidate;
                break;
            } catch { /* try the next URL from this source */ }
        }
        if (!selected) return res.status(502).json({ error: 'This source returned no reachable media host.' });

        res.json({
            url: selected.url,
            type: selected.type || streams.type,
            source: selected.server || streams.server || sourceKey,
            quality: selected.quality || streams.quality,
            allUrls: Array.isArray(streams.allUrls) ? streams.allUrls : []
        });

    } catch (error) {
        console.error('Error resolving stream:', error);
        res.status(500).json({ error: 'Failed to resolve stream', details: error.message });
    }
});

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_SOURCE = process.env.VYLA_SOURCE_KEY || 'vidlink';

app.get('/health', (_req, res) => res.status(sdk ? 200 : 503).json({ status: sdk ? 'healthy' : 'starting', service: 'vyla-backend', sdkReady: Boolean(sdk) }));

app.get('/sources', (_req, res) => {
    if (!sdk) return res.status(503).json({ error: 'SDK not ready' });
    res.json({ defaultSource: DEFAULT_SOURCE, sources: sdk.getSources(true).map(({ key, label, dedicated }) => ({ key, label, dedicated: Boolean(dedicated) })) });
});

initSDK().then(() => {
    app.listen(PORT, () => {
        console.log(`Vyla Service running on port ${PORT}`);
    });
}).catch(err => {
    console.error("Fatal startup error:", err);
});