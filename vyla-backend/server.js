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

// Quality-aware source resolution. Auto mode samples enabled providers in a
// bounded worker pool, then selects the best explicitly reported resolution.
// Manual source mode keeps the prior first-working-source behavior.
const withTimeout = (promise, ms, label) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    Promise.resolve(promise).then(
        value => { clearTimeout(timer); resolve(value); },
        error => { clearTimeout(timer); reject(error); }
    );
});

const SOURCE_TIMEOUT_MS = Math.max(3000, Number(process.env.SOURCE_TIMEOUT_MS) || 8000);
const QUALITY_SCAN_CONCURRENCY = Math.min(32, Math.max(4, Number(process.env.QUALITY_SCAN_CONCURRENCY) || 24));

function qualityRank(candidate, streams) {
    const raw = [candidate?.quality, candidate?.resolution, candidate?.height,
        streams?.quality, streams?.resolution, streams?.height]
        .filter(value => value !== undefined && value !== null)
        .join(' ').toLowerCase();
    const match = raw.match(/(?:^|\D)(2160|1440|1080|720|576|540|480|360|240)(?:p)?(?:\D|$)/);
    if (match) return Number(match[1]);
    if (/\b(4k|uhd)\b/.test(raw)) return 2160;
    if (/\b(qhd)\b/.test(raw)) return 1440;
    if (/\b(full\s*hd|fhd)\b/.test(raw)) return 1080;
    if (/\b(hd)\b/.test(raw)) return 720;
    return 0; // Unknown is never presented as a verified resolution.
}

function getValidCandidates(streams, source) {
    if (!streams || typeof streams !== 'object') return [];
    const rawCandidates = [
        ...(Array.isArray(streams.allUrls) ? streams.allUrls : []),
        ...(streams.url ? [streams] : []),
    ];
    const seen = new Set();
    return rawCandidates.filter(candidate => {
        if (typeof candidate?.url !== 'string' || seen.has(candidate.url)) return false;
        try {
            const parsed = new URL(candidate.url);
            if (!['http:', 'https:'].includes(parsed.protocol)) return false;
            seen.add(candidate.url);
            return true;
        } catch { return false; }
    }).map(candidate => ({
        candidate,
        source,
        rank: qualityRank(candidate, streams),
        quality: candidate.quality || candidate.resolution || streams.quality || streams.resolution || null,
    }));
}

function responseFor(best, orderedSources) {
    const { candidate: selected, source, quality } = best;
    return {
        url: selected.url,
        type: selected.type || best.streams?.type || 'hls',
        source: selected.server || best.streams?.server || source.label || source.key,
        sourceKey: source.key,
        sourcesRemaining: Math.max(0, orderedSources.length - 1),
        quality,
        qualityRank: best.rank || null,
        allUrls: best.streams?.allUrls || [selected],
    };
}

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
    console.log(`Resolving ${type} ${id}; mode: ${requestedSource ? 'manual' : 'quality-auto'}; preferred: ${requestedSource || DEFAULT_SOURCE}; excluded: ${[...excludedSources].join(',') || 'none'}; candidates: ${orderedSources.length}`);

    // A user-selected provider remains authoritative: use it first and return
    // as soon as it yields a playable URL, preserving manual source semantics.
    if (requestedSource) {
        for (const source of orderedSources) {
            try {
                const streams = await withTimeout(sdk.getStream(source.key, id, season, episode), SOURCE_TIMEOUT_MS, `Source ${source.key}`);
                const candidates = getValidCandidates(streams, source);
                if (!candidates.length) {
                    failures.push({ source: source.key, reason: 'No valid HTTP media URL returned' });
                    continue;
                }
                const best = candidates.sort((a, b) => b.rank - a.rank)[0];
                best.streams = streams;
                console.log(`Resolved ${type} ${id} using ${source.key} (${best.quality || 'quality unknown'})`);
                return res.json(responseFor(best, orderedSources));
            } catch (error) {
                const reason = error?.message || 'Unknown source error';
                failures.push({ source: source.key, reason });
                console.warn(`Source ${source.key} failed for ${id}: ${reason}`);
            }
        }
    } else {
        // Bounded concurrency avoids firing dozens of provider requests at once.
        const results = new Array(orderedSources.length);
        let nextIndex = 0;
        const worker = async () => {
            while (true) {
                const index = nextIndex++;
                if (index >= orderedSources.length) return;
                const source = orderedSources[index];
                try {
                    const streams = await withTimeout(sdk.getStream(source.key, id, season, episode), SOURCE_TIMEOUT_MS, `Source ${source.key}`);
                    const candidates = getValidCandidates(streams, source);
                    if (!candidates.length) {
                        failures.push({ source: source.key, reason: 'No valid HTTP media URL returned' });
                        continue;
                    }
                    const best = candidates.sort((a, b) => b.rank - a.rank)[0];
                    best.streams = streams;
                    results[index] = best;
                    console.log(`Quality candidate ${source.key}: ${best.quality || 'unknown'}`);
                } catch (error) {
                    const reason = error?.message || 'Unknown source error';
                    failures.push({ source: source.key, reason });
                    console.warn(`Source ${source.key} failed for ${id}: ${reason}`);
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(QUALITY_SCAN_CONCURRENCY, orderedSources.length) }, worker));
        const validResults = results.filter(Boolean);
        if (validResults.length) {
            // Stable tie-break: retain the provider's existing preference order.
            validResults.sort((a, b) => b.rank - a.rank);
            const best = validResults[0];
            console.log(`Selected ${best.source.key} for ${type} ${id}: ${best.quality || 'quality unknown'} (${validResults.length} valid providers)`);
            return res.json(responseFor(best, orderedSources));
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