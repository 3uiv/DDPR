import express from 'express';
import cors from 'cors';
import VylaSDK from './sdk/src/sdk.js';
import pg from 'pg';

const { Pool } = pg;
let db = process.env.DATABASE_URL ? new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false },
    max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000,
}) : null;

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

// Shared provider health. PostgreSQL is the source of truth; the Map is a hot cache.
// Every DDPRflix host must report to this same backend to share one global history.
const providerHealth = new Map();
function healthFor(key) {
    if (!providerHealth.has(key)) providerHealth.set(key, {
        resolveSuccesses: 0, resolveFailures: 0, playbackSuccesses: 0,
        playbackFailures: 0, avgResolveMs: 0, lastQuality: null, lastSeen: null
    });
    return providerHealth.get(key);
}
async function initHealthStore() {
    if (!db) {
        console.warn('DATABASE_URL is not configured; provider metrics are process-local and will reset on restart.');
        return;
    }
    await db.query(`CREATE TABLE IF NOT EXISTS provider_health (
        provider_key TEXT PRIMARY KEY,
        resolve_successes BIGINT NOT NULL DEFAULT 0,
        resolve_failures BIGINT NOT NULL DEFAULT 0,
        playback_successes BIGINT NOT NULL DEFAULT 0,
        playback_failures BIGINT NOT NULL DEFAULT 0,
        avg_resolve_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
        last_quality TEXT,
        last_seen TIMESTAMPTZ
    )`);
    const { rows } = await db.query('SELECT * FROM provider_health');
    for (const row of rows) providerHealth.set(row.provider_key, {
        resolveSuccesses: Number(row.resolve_successes), resolveFailures: Number(row.resolve_failures),
        playbackSuccesses: Number(row.playback_successes), playbackFailures: Number(row.playback_failures),
        avgResolveMs: Number(row.avg_resolve_ms), lastQuality: row.last_quality,
        lastSeen: row.last_seen ? new Date(row.last_seen).toISOString() : null
    });
    console.log(`Loaded persistent health history for ${rows.length} providers.`);
}
async function persistResolve(key, ok, elapsedMs, quality = null) {
    if (!db) return;
    await db.query(`INSERT INTO provider_health (provider_key, resolve_successes, resolve_failures, avg_resolve_ms, last_quality, last_seen)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (provider_key) DO UPDATE SET
        resolve_successes = provider_health.resolve_successes + EXCLUDED.resolve_successes,
        resolve_failures = provider_health.resolve_failures + EXCLUDED.resolve_failures,
        avg_resolve_ms = CASE WHEN provider_health.avg_resolve_ms = 0 THEN EXCLUDED.avg_resolve_ms
            ELSE provider_health.avg_resolve_ms * 0.8 + EXCLUDED.avg_resolve_ms * 0.2 END,
        last_quality = COALESCE(EXCLUDED.last_quality, provider_health.last_quality), last_seen = NOW()`,
        [key, ok ? 1 : 0, ok ? 0 : 1, elapsedMs, quality ? String(quality).slice(0, 24) : null]);
}
function recordResolve(key, ok, elapsedMs, quality = null) {
    const h = healthFor(key);
    if (ok) h.resolveSuccesses++; else h.resolveFailures++;
    h.avgResolveMs = h.avgResolveMs ? h.avgResolveMs * 0.8 + elapsedMs * 0.2 : elapsedMs;
    if (quality) h.lastQuality = String(quality).slice(0, 24);
    h.lastSeen = new Date().toISOString();
    persistResolve(key, ok, elapsedMs, quality).catch(error => console.error('Could not persist provider resolve metric:', error.message));
}
function healthScore(key) {
    const h = healthFor(key);
    const playbackTotal = h.playbackSuccesses + h.playbackFailures;
    const resolveTotal = h.resolveSuccesses + h.resolveFailures;
    const playbackRate = (h.playbackSuccesses + 1) / (playbackTotal + 2);
    const resolveRate = (h.resolveSuccesses + 1) / (resolveTotal + 2);
    return { playbackRate, resolveRate, avgResolveMs: h.avgResolveMs || 60000 };
}

async function initSDK() {
    try {
        console.log('Initializing Vyla SDK...');
        sdk = new VylaSDK(CONFIG);
        console.log('Vyla SDK Ready.');
    } catch (error) {
        console.error('Failed to initialize SDK:', error);
    }
}

// Quality- and reliability-aware source resolution. Auto mode samples enabled
// providers in a bounded worker pool, then ranks explicit resolution metadata
// alongside observed playback success. Manual source mode stays unchanged.
const withTimeout = (promise, ms, label) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    Promise.resolve(promise).then(
        value => { clearTimeout(timer); resolve(value); },
        error => { clearTimeout(timer); reject(error); }
    );
});

const SOURCE_TIMEOUT_MS = Math.max(3000, Number(process.env.SOURCE_TIMEOUT_MS) || 7000);
// Respect each provider's configured timeout. Several resolvers (including CNO)
// perform multiple sequential requests and cannot finish inside the old 7s cap.
const sourceTimeoutMs = source => Math.max(SOURCE_TIMEOUT_MS, Number(source?.timeout) || SOURCE_TIMEOUT_MS);
const QUALITY_SCAN_CONCURRENCY = Math.min(32, Math.max(4, Number(process.env.QUALITY_SCAN_CONCURRENCY) || 32));
// Return a usable candidate quickly when one is available, while the remaining
// provider workers continue collecting quality and reliability data.
const QUALITY_FAST_RESPONSE_MS = Math.min(8000, Math.max(1000, Number(process.env.QUALITY_FAST_RESPONSE_MS) || 3500));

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


const BACKEND_PUBLIC_URL = (process.env.BACKEND_PUBLIC_URL || 'https://vyla-backend-production.up.railway.app').replace(/\/+$/, '');
function providerConfig(sourceKey) {
    return sdk?.getSources(true).find(item => item.key === sourceKey) || null;
}
function providerAllowsUrl(source, rawUrl) {
    let parsed;
    try { parsed = new URL(rawUrl); } catch { return false; }
    if (!['https:', 'http:'].includes(parsed.protocol)) return false;
    if (parsed.username || parsed.password || ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) return false;
    const rules = Array.isArray(source?.cdnHeaders) ? source.cdnHeaders : [];
    return rules.some(rule => {
        try { rule.pattern.lastIndex = 0; return rule.pattern.test(parsed.hostname) || rule.pattern.test(parsed.href); }
        catch { return false; }
    });
}
function proxyUrlFor(sourceKey, target, streamHeaders = {}) {
    const safeHeaders = {};
    for (const [key, value] of Object.entries(streamHeaders || {})) {
        if (typeof value === 'string' && ['referer', 'origin', 'user-agent', 'accept', 'accept-language'].includes(key.toLowerCase())) {
            safeHeaders[key] = value.slice(0, 1000);
        }
    }
    const encodedHeaders = Buffer.from(JSON.stringify(safeHeaders)).toString('base64url');
    return BACKEND_PUBLIC_URL + '/stream/' + encodeURIComponent(sourceKey) + '?url=' + encodeURIComponent(target) + (encodedHeaders ? '&h=' + encodeURIComponent(encodedHeaders) : '');
}
function rewriteHlsPlaylist(text, baseUrl, sourceKey, streamHeaders = {}) {
    const rewrite = value => {
        try {
            const absolute = new URL(value, baseUrl).href;
            // Keep provider-required headers on child playlists, segments, keys and maps.
            return proxyUrlFor(sourceKey, absolute, streamHeaders);
        } catch { return value; }
    };
    return text.split(/\r?\n/).map(line => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, (_m, uri) => 'URI="' + rewrite(uri) + '"');
        }
        return rewrite(trimmed);
    }).join('\n');
}
app.get('/stream/:sourceKey', async (req, res) => {
    const source = providerConfig(req.params.sourceKey);
    const target = String(req.query.url || '');
    if (!source || !providerAllowsUrl(source, target)) return res.status(403).json({ error: 'Stream host is not authorized for this provider.' });
    try {
        const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' };
        let resolvedHeaders = {};
        try {
            const raw = String(req.query.h || '');
            if (raw.length <= 4096) resolvedHeaders = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) || {};
        } catch { resolvedHeaders = {}; }
        const candidateHeaders = source.cdnHeaders?.find(rule => { try { rule.pattern.lastIndex = 0; return rule.pattern.test(target); } catch { return false; } })?.headers || {};
        for (const [key, value] of Object.entries({ ...candidateHeaders, ...resolvedHeaders })) {
            if (typeof value === 'string' && !['host', 'content-length'].includes(key.toLowerCase())) headers[key] = value;
        }
        if (req.headers.range) headers.Range = req.headers.range;
        const upstream = await fetch(target, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) });
        if (!providerAllowsUrl(source, upstream.url)) return res.status(403).end('Redirected stream host is not authorized.');
        const contentType = upstream.headers.get('content-type') || '';
        const isPlaylist = /mpegurl/i.test(contentType) || /\.m3u8(?:$|[?#])/i.test(upstream.url);
        res.status(upstream.status);
        for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) {
            const value = upstream.headers.get(name);
            if (value && !(isPlaylist && name === 'content-length')) res.setHeader(name, value);
        }
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'no-store');
        if (isPlaylist && upstream.ok) {
            const body = await upstream.text();
            res.type('application/vnd.apple.mpegurl').send(rewriteHlsPlaylist(body, upstream.url, source.key, headers));
            return;
        }
        if (!upstream.body) return res.end();
        const reader = upstream.body.getReader();
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!res.write(Buffer.from(value))) await new Promise(resolve => res.once('drain', resolve));
            }
            res.end();
        } finally { reader.releaseLock(); }
    } catch (error) {
        if (!res.headersSent) res.status(502).json({ error: 'Upstream stream request failed.', detail: error?.message || 'Unknown error' });
        else res.destroy(error);
    }
});

function responseFor(best, orderedSources) {
    const { candidate: selected, source, quality } = best;
    return {
        url: (selected.type || best.streams?.type || 'hls') === 'hls' && providerAllowsUrl(source, selected.url)
            ? proxyUrlFor(source.key, selected.url, selected.headers || best.streams?.headers || {})
            : selected.url,
        originalUrl: selected.url,
        type: selected.type || best.streams?.type || 'hls',
        source: selected.server || best.streams?.server || source.label || source.key,
        sourceKey: source.key,
        sourcesRemaining: Math.max(0, orderedSources.length - 1),
        quality,
        qualityRank: best.rank || null,
        // Preserve provider-required request headers (e.g. CNO Referer/Origin).
        headers: selected.headers || best.streams?.headers || {},
        allUrls: best.streams?.allUrls || [selected],
    };
}

app.get('/embeds', (req, res) => {
    if (!sdk) return res.status(503).json({ error: 'SDK not ready' });
    const type = String(req.query.type || '').trim();
    const id = String(req.query.tmdbId || '').trim();
    const season = req.query.season == null ? null : Number.parseInt(req.query.season, 10);
    const episode = req.query.episode == null ? null : Number.parseInt(req.query.episode, 10);
    if (!['movie', 'tv'].includes(type) || !/^\d+$/.test(id)) {
        return res.status(400).json({ error: 'A valid media type and numeric TMDB ID are required.' });
    }
    if (type === 'tv' && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1)) {
        return res.status(400).json({ error: 'TV embeds require valid season and episode numbers.' });
    }
    const embeds = sdk.getEmbedUrls(id, type === 'tv' ? season : null, type === 'tv' ? episode : null)
        .sort((a, b) => Number(a.ads) - Number(b.ads));
    res.set('Cache-Control', 'no-store').json({ embeds });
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
        : [...availableSources].sort((a, b) => {
            // Check providers with a proven high-quality history earlier, so
            // the fixed scan deadline is spent on the most promising sources.
            // This changes scan order only; it never removes a provider.
            const ah = healthScore(a.key), bh = healthScore(b.key);
            const aq = qualityRank({ quality: providerHealth.get(a.key)?.lastQuality }, null);
            const bq = qualityRank({ quality: providerHealth.get(b.key)?.lastQuality }, null);
            if (bq !== aq) return bq - aq;
            if (bh.playbackRate !== ah.playbackRate) return bh.playbackRate - ah.playbackRate;
            if (bh.resolveRate !== ah.resolveRate) return bh.resolveRate - ah.resolveRate;
            if (ah.avgResolveMs !== bh.avgResolveMs) return ah.avgResolveMs - bh.avgResolveMs;
            if (a.key === DEFAULT_SOURCE) return -1;
            if (b.key === DEFAULT_SOURCE) return 1;
            return 0;
        });

    const failures = [];
    console.log(`Resolving ${type} ${id}; mode: ${requestedSource ? 'manual' : 'quality-auto'}; preferred: ${requestedSource || DEFAULT_SOURCE}; excluded: ${[...excludedSources].join(',') || 'none'}; candidates: ${orderedSources.length}`);

    // A user-selected provider remains authoritative: use it first and return
    // as soon as it yields a playable URL, preserving manual source semantics.
    if (requestedSource) {
        for (const source of orderedSources) {
            const sourceStarted = Date.now();
            try {
                const streams = await withTimeout(sdk.getStream(source.key, id, season, episode), sourceTimeoutMs(source), `Source ${source.key}`);
                const candidates = getValidCandidates(streams, source);
                if (!candidates.length) {
                    recordResolve(source.key, false, Date.now() - sourceStarted);
                    failures.push({ source: source.key, reason: 'No valid HTTP media URL returned' });
                    continue;
                }
                const best = candidates.sort((a, b) => b.rank - a.rank)[0];
                best.streams = streams;
                recordResolve(source.key, true, Date.now() - sourceStarted, best.quality);
                console.log(`Resolved ${type} ${id} using ${source.key} (${best.quality || 'quality unknown'})`);
                return res.json(responseFor(best, orderedSources));
            } catch (error) {
                const reason = error?.message || 'Unknown source error';
                recordResolve(source.key, false, Date.now() - sourceStarted);
                failures.push({ source: source.key, reason });
                console.warn(`Source ${source.key} failed for ${id}: ${reason}`);
            }
        }
    } else {
        // Scan concurrently, but cap total request time so slow providers cannot
        // hold up playback after a usable stream has already been found.
        const results = new Array(orderedSources.length);
        let nextIndex = 0;
        let scanExpired = false;
        const worker = async () => {
            while (!scanExpired) {
                const index = nextIndex++;
                if (index >= orderedSources.length) return;
                const source = orderedSources[index];
                const sourceStarted = Date.now();
                try {
                    const streams = await withTimeout(sdk.getStream(source.key, id, season, episode), sourceTimeoutMs(source), `Source ${source.key}`);
                    const candidates = getValidCandidates(streams, source);
                    if (!candidates.length) {
                        recordResolve(source.key, false, Date.now() - sourceStarted);
                        failures.push({ source: source.key, reason: 'No valid HTTP media URL returned' });
                        continue;
                    }
                    const best = candidates.sort((a, b) => b.rank - a.rank)[0];
                    best.streams = streams;
                    recordResolve(source.key, true, Date.now() - sourceStarted, best.quality);
                    results[index] = best;
                    console.log(`Quality candidate ${source.key}: ${best.quality || 'unknown'}`);
                } catch (error) {
                    const reason = error?.message || 'Unknown source error';
                    recordResolve(source.key, false, Date.now() - sourceStarted);
                    failures.push({ source: source.key, reason });
                    console.warn(`Source ${source.key} failed for ${id}: ${reason}`);
                }
            }
        };
        const workersPromise = Promise.all(
            Array.from({ length: Math.min(QUALITY_SCAN_CONCURRENCY, orderedSources.length) }, worker)
        );
        const scanDeadlineMs = Math.max(5000, Number(process.env.QUALITY_SCAN_DEADLINE_MS) || 15000);
        let deadlineTimer;
        const deadlinePromise = new Promise(resolve => {
            deadlineTimer = setTimeout(() => {
                scanExpired = true;
                resolve('deadline');
            }, scanDeadlineMs);
        });
        // Clear the deadline timer if every provider finishes first. If we return
        // early, this timer remains active to bound the background scan.
        workersPromise.then(() => clearTimeout(deadlineTimer));

        const fastOutcome = await Promise.race([
            workersPromise.then(() => 'complete'),
            new Promise(resolve => setTimeout(() => resolve('fast-window'), QUALITY_FAST_RESPONSE_MS)),
        ]);
        let scanOutcome = fastOutcome;

        if (fastOutcome === 'fast-window' && results.some(Boolean)) {
            // Do not set scanExpired here: in-flight workers and the worker pool
            // keep testing providers after the response, recording their metrics.
            console.log(`Returning an early quality candidate after ${QUALITY_FAST_RESPONSE_MS}ms for ${type} ${id}; provider scan continues in background.`);
            scanOutcome = 'fast-candidate';
        } else if (fastOutcome === 'fast-window') {
            // No candidate yet: keep waiting for a result, up to the full deadline.
            scanOutcome = await Promise.race([
                workersPromise.then(() => 'complete'),
                deadlinePromise,
            ]);
        }

        if (scanOutcome === 'deadline') {
            scanExpired = true;
            console.warn(`Automatic source scan reached ${scanDeadlineMs}ms deadline for ${type} ${id}; selecting from results found so far.`);
        }
        const validResults = results.filter(Boolean);
        if (validResults.length) {
            // Quality-first selection: a verified higher resolution always
            // outranks a lower one. Reliability and speed break quality ties.
            validResults.sort((a, b) => {
                if (b.rank !== a.rank) return b.rank - a.rank;
                const ah = healthScore(a.source.key), bh = healthScore(b.source.key);
                if (bh.playbackRate !== ah.playbackRate) return bh.playbackRate - ah.playbackRate;
                if (bh.resolveRate !== ah.resolveRate) return bh.resolveRate - ah.resolveRate;
                if (ah.avgResolveMs !== bh.avgResolveMs) return ah.avgResolveMs - bh.avgResolveMs;
                return orderedSources.indexOf(a.source) - orderedSources.indexOf(b.source);
            });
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

app.post('/provider-report', async (req, res) => {
    const key = typeof req.body?.sourceKey === 'string' ? req.body.sourceKey.trim().slice(0, 100) : '';
    const outcome = req.body?.outcome;
    if (!key || !['playback-success', 'playback-failure'].includes(outcome)) {
        return res.status(400).json({ error: 'A sourceKey and valid playback outcome are required.' });
    }
    if (!sdk || !sdk.getSources(true).some(source => source.key === key)) {
        return res.status(400).json({ error: 'Unknown playback source.' });
    }
    const h = healthFor(key);
    const success = outcome === 'playback-success';
    if (success) h.playbackSuccesses++; else h.playbackFailures++;
    h.lastSeen = new Date().toISOString();
    if (db) {
        try {
            await db.query(`INSERT INTO provider_health (provider_key, playback_successes, playback_failures, last_seen)
                VALUES ($1, $2, $3, NOW()) ON CONFLICT (provider_key) DO UPDATE SET
                playback_successes = provider_health.playback_successes + EXCLUDED.playback_successes,
                playback_failures = provider_health.playback_failures + EXCLUDED.playback_failures, last_seen = NOW()`,
                [key, success ? 1 : 0, success ? 0 : 1]);
        } catch (error) {
            if (success) h.playbackSuccesses--; else h.playbackFailures--;
            console.error('Could not persist playback report:', error.message);
            return res.status(503).json({ error: 'Provider report could not be saved.' });
        }
    }
    res.json({ ok: true, persistent: Boolean(db) });
});

app.get('/diagnostics/providers', (_req, res) => {
    const sources = sdk ? sdk.getSources(true) : [];
    const rows = sources.map(source => {
        const h = healthFor(source.key);
        const total = h.playbackSuccesses + h.playbackFailures;
        return {
            key: source.key, label: source.label,
            resolveSuccesses: h.resolveSuccesses, resolveFailures: h.resolveFailures,
            playbackSuccesses: h.playbackSuccesses, playbackFailures: h.playbackFailures,
            playbackSuccessRate: total ? Number((h.playbackSuccesses / total).toFixed(3)) : null,
            avgResolveMs: Math.round(h.avgResolveMs || 0), lastQuality: h.lastQuality,
            lastSeen: h.lastSeen
        };
    });
    res.set('Cache-Control', 'no-store').json({ generatedAt: new Date().toISOString(), persistent: Boolean(db), scope: 'shared-backend', note: db ? 'Persistent shared provider history.' : 'Process-local metrics; configure DATABASE_URL for persistence.', providers: rows });
});

app.get('/sources', (_req, res) => {
    if (!sdk) return res.status(503).json({ error: 'SDK not ready' });
    res.json({ defaultSource: DEFAULT_SOURCE, sources: sdk.getSources(true).map(({ key, label, dedicated }) => ({ key, label, dedicated: Boolean(dedicated) })) });
});

// A temporary PostgreSQL outage must not prevent playback from starting.
// Continue in process-local mode and expose persistence=false until redeployed/restarted.
initHealthStore().catch(async err => {
    console.error('Persistent provider history unavailable; starting in degraded mode:', err?.message || err);
    if (db) {
        try { await db.end(); } catch {}
        db = null;
    }
}).then(initSDK).then(() => {
    app.listen(PORT, () => {
        console.log(`Vyla Service running on port ${PORT}`);
    });
}).catch(err => {
    console.error("Fatal startup error:", err);
});