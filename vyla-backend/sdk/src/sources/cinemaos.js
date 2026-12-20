import crypto from 'node:crypto';
import { formatStreamResult, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const BASE_URL = 'https://cinemaos.live';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const PRIMARY_KEY = 'a7f3b9c2e8d4f1a6b5c9e2d7f4a8b3c6e1d9f7a4b2c8e5d3f9a6b4c1e7d2f8a5';
const SECONDARY_KEY = 'd3f8a5b2c9e6d1f7a4b8c5e2d9f3a6b1c7e4d8f2a9b5c3e7d4f1a8b6c2e9d5f3';
const ENCRYPTION_KEY = 'a1b2c3d4e4f6477658455678901477567890abcdef1234567890abcdef123456';
const SCRAPERS = ['s3', 'mb2', 'z2', 'ntm', 'q4', 'va', 'vn'];

function generateContentHash(content) {
    const parts = [];
    if (content.tmdbId) parts.push(`tmdbId:${content.tmdbId}`);
    if (content.imdbId) parts.push(`imdbId:${content.imdbId}`);
    if (content.seasonId && content.seasonId !== '') parts.push(`seasonId:${content.seasonId}`);
    if (content.episodeId && content.episodeId !== '') parts.push(`episodeId:${content.episodeId}`);
    const dataStr = parts.join('|');
    const step1 = crypto.createHmac('sha256', PRIMARY_KEY).update(dataStr).digest('hex');
    return crypto.createHmac('sha256', SECONDARY_KEY).update(step1).digest('hex');
}

function decryptData(payload) {
    try {
        if (!payload || !payload.encrypted || !payload.cin || !payload.mao) {
            return payload;
        }
        const iv = Buffer.from(payload.cin, 'hex');
        const authTag = Buffer.from(payload.mao, 'hex');
        const salt = payload.salt
            ? Buffer.from(payload.salt, 'hex')
            : crypto.createHash('sha256').update(iv).digest().subarray(0, 32);
        const derivedKey = crypto.pbkdf2Sync(ENCRYPTION_KEY, salt, 100000, 32, 'sha256');
        const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
        decipher.setAuthTag(authTag);
        const decryptedBuf = Buffer.concat([
            decipher.update(Buffer.from(payload.encrypted, 'hex')),
            decipher.final(),
        ]);
        const decryptedStr = decryptedBuf.toString('utf8');
        try {
            return JSON.parse(decryptedStr);
        } catch {
            return decryptedStr;
        }
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const season = isTv ? (Number(s) || 1) : 1;
    const episode = isTv ? (Number(e) || 1) : 1;
    const targetUrl = isTv
        ? `${BASE_URL}/player/${id}/${season}/${episode}`
        : `${BASE_URL}/player/${id}`;

    try {
        const pageRes = await fetch(targetUrl, {
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${BASE_URL}/`,
            },
            signal: AbortSignal.timeout(6000),
        });
        if (!pageRes.ok) return null;
        const pageHtml = await pageRes.text();

        const tokenMatch = pageHtml.match(/scrapeToken[\\]*":[\\]*"([^"\\]+)/);
        const scrapeToken = tokenMatch ? tokenMatch[1] : null;
        if (!scrapeToken) return null;

        const tmdbMatch = pageHtml.match(/tmdbId[\\]*":[\\]*"?(\d+)/);
        const titleMatch = pageHtml.match(/title[\\]*":[\\]*"([^"\\]+)/);
        const imdbMatch = pageHtml.match(/imdb_id[\\]*":[\\]*"([^"\\]+)/);
        const yearMatch = pageHtml.match(/release_date[\\]*":[\\]*"(\d{4})/);

        let title = titleMatch ? titleMatch[1] : '';
        let imdbId = imdbMatch ? imdbMatch[1] : '';
        let ry = yearMatch ? yearMatch[1] : '';

        if (!title || !imdbId || !ry) {
            const meta = await getTmdbMetadata(id, isTv, resolveTmdbKey(args, sdk));
            if (!title) title = meta?.title || 'Unknown';
            if (!imdbId) imdbId = meta?.imdbId || '';
            if (!ry && meta?.year) ry = String(meta.year);
        }

        const tmdbId = String(tmdbMatch ? tmdbMatch[1] : id);
        const seasonId = isTv ? String(season) : '';
        const episodeId = isTv ? String(episode) : '';
        const secret = generateContentHash({
            tmdbId,
            imdbId,
            ...(isTv ? { seasonId, episodeId } : {}),
        });

        const scraperResults = await Promise.allSettled(
            SCRAPERS.map(async (scraperId) => {
                const query = new URLSearchParams({
                    type: isTv ? 'tv' : 'movie',
                    tmdbId,
                    imdbId,
                    ...(isTv ? { seasonId, episodeId } : {}),
                    t: title,
                    ry,
                    secret,
                    _st: scrapeToken,
                    scraper: scraperId,
                });

                const res = await fetch(`${BASE_URL}/api/relay/scrape?${query.toString()}`, {
                    headers: {
                        'User-Agent': USER_AGENT,
                        Referer: targetUrl,
                    },
                    signal: AbortSignal.timeout(8000),
                });
                if (!res.ok) return null;
                const data = await res.json();
                if (data && data.encrypted && data.data) {
                    return decryptData(data.data);
                }
                return data;
            })
        );

        const allSources = [];

        for (const res of scraperResults) {
            if (res.status !== 'fulfilled' || !res.value) continue;
            const data = res.value;
            if (!data.sources || typeof data.sources !== 'object') continue;

            for (const [sourceName, sourceObj] of Object.entries(data.sources)) {
                if (!sourceObj) continue;

                let streamUrl = null;
                let headers = {
                    Referer: `${BASE_URL}/`,
                    Origin: BASE_URL,
                    'User-Agent': USER_AGENT,
                };

                if (Array.isArray(sourceObj.alternates)) {
                    const sacdnAlt = sourceObj.alternates.find(a => a.type === 'sacdn' && a.url);
                    const hlsproxyAlt = sourceObj.alternates.find(a => a.type === 'hlsproxy' && a.url);
                    const rawAlt = sourceObj.alternates.find(a => a.type === 'raw' && a.url);

                    if (sacdnAlt) {
                        streamUrl = sacdnAlt.url;
                    } else if (hlsproxyAlt) {
                        streamUrl = hlsproxyAlt.url;
                    } else if (rawAlt) {
                        streamUrl = rawAlt.url;
                        if (rawAlt.headers) headers = { ...headers, ...rawAlt.headers };
                    }
                }

                if (!streamUrl && sourceObj.rawUrl) streamUrl = sourceObj.rawUrl;
                if (!streamUrl && sourceObj.url) streamUrl = sourceObj.url;

                if (streamUrl) {
                    allSources.push({
                        url: streamUrl,
                        server: `${data.name || 'CinemaOS'} - ${sourceName}`,
                        quality: sourceObj.bitrate || (sourceName.includes('4K') ? '4K' : '1080p'),
                        headers,
                    });
                }
            }
        }

        return formatStreamResult(allSources);
    } catch {
        return null;
    }
}