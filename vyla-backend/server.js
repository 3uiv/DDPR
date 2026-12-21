import express from 'express';
import cors from 'cors';
import VylaSDK from './sdk/src/sdk.js';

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

// Resolve a title against the requested source first, then automatically fall
// through the remaining enabled sources. A DNS lookup is deliberately not used
// as a playback test: provider URLs can require headers, redirects, or signed
// query strings, and DNS success does not prove that a browser can play them.
const withTimeout = (promise, ms, label) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    Promise.resolve(promise).then(
        value => { clearTimeout(timer); resolve(value); },
        error => { clearTimeout(timer); reject(error); }
    );
});

app.get('/resolve/:type/:id', async (req, res) => {
    if (!sdk) return res.status(503).json({ error: 'SDK not ready' });

    const { type, id } = req.params;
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
    if (!['movie', 'series'].includes(type) || !/^\d+$/.test(id)) {
        return res.status(400).json({ error: 'Invalid media type or TMDB ID.' });
    }
    if (type === 'series' && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1)) {
        return res.status(400).json({ error: 'Series playback requires valid season and episode numbers.' });
    }

    const requestedSource = String(req.query.source || '').trim();
    const excludedSources = new Set(String(req.query.exclude || '').split(',').map(key => key.trim()).filter(Boolean));
    const enabledSources = sdk.getSources(true);
    const availableSources = enabledSources.filter(source => !excludedSources.has(source.key));
    const orderedSources = requestedSource
        ? [
            ...availableSources.filter(source => source.key === requestedSource),
            ...availableSources.filter(source => source.key !== requestedSource),
          ]
        : [
            ...availableSources.filter(source => source.key === DEFAULT_SOURCE),
            ...availableSources.filter(source => source.key !== DEFAULT_SOURCE),
          ];

    const failures = [];
    console.log(`Resolving ${type} ${id}; preferred source: ${requestedSource || DEFAULT_SOURCE}; excluded: ${[...excludedSources].join(',') || 'none'}; candidates: ${orderedSources.length}`);

    for (const source of orderedSources) {
        try {
            const streams = await withTimeout(
                sdk.getStream(source.key, id, season, episode),
                12000,
                `Source ${source.key}`
            );
            if (!streams || typeof streams !== 'object') {
                failures.push({ source: source.key, reason: 'No stream returned' });
                continue;
            }

            const candidates = [
                ...(Array.isArray(streams.allUrls) ? streams.allUrls : []),
                ...(streams.url ? [streams] : []),
            ];
            const selected = candidates.find(candidate => {
                if (typeof candidate?.url !== 'string') return false;
                try {
                    const parsed = new URL(candidate.url);
                    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
                } catch { return false; }
            });
            if (!selected) {
                failures.push({ source: source.key, reason: 'No valid HTTP media URL returned' });
                continue;
            }

            console.log(`Resolved ${type} ${id} using ${source.key}`);
            return res.json({
                url: selected.url,
                type: selected.type || streams.type || 'hls',
                source: selected.server || streams.server || source.label || source.key,
                sourceKey: source.key,
                sourcesRemaining: Math.max(0, orderedSources.length - 1),
                quality: selected.quality || streams.quality || null,
                allUrls: candidates,
            });
        } catch (error) {
            const reason = error?.message || 'Unknown source error';
            failures.push({ source: source.key, reason });
            console.warn(`Source ${source.key} failed for ${id}: ${reason}`);
        }
    }

    console.error(`All ${orderedSources.length} sources failed for ${type} ${id}`);
    return res.status(502).json({
        error: 'No source returned a usable stream.',
        preferredSource: requestedSource || DEFAULT_SOURCE,
        excludedSources: [...excludedSources],
        attempted: failures.length,
        failures: failures.slice(0, 12),
    });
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