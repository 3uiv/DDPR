import { USER_AGENT, getTmdbMetadata, resolveTmdbKey } from '../utils/helpers.js';

const API_BASE = 'https://api.hicine.sbs';
const FALLBACK_WORKER_BASE = 'https://quiet-lab-41f9.yolku.workers.dev';
const KNOWN_DEAD_WORKERS = new Set([
    'snowy-sea-35bf.rukoy.workers.dev'
]);

const HEADERS = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
};

const PLAYBACK_HEADERS = {
    'User-Agent': USER_AGENT,
};

function normalizeTitle(s) {
    return String(s || '').toLowerCase()
        .replace(/^(the|a|an)\s+/i, '')
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function isTitleCompatible(foundTitle, expectedTitle) {
    if (!foundTitle || !expectedTitle) return true;
    const f = normalizeTitle(foundTitle);
    const e = normalizeTitle(expectedTitle);
    if (f === e) return true;
    if (f.startsWith(e + ' ') || e.startsWith(f + ' ')) return true;
    return false;
}

function extractQuality(text) {
    const s = String(text || '');
    const m = s.match(/\b(2160p|1440p|1080p|720p|480p|360p)\b/i) || s.match(/\b4k\b/i);
    if (!m) return '';
    const q = m[1] ? m[1].toLowerCase() : '4k';
    return q === '4k' ? '2160p' : q;
}

function extractSize(text) {
    const m = String(text || '').match(/([\d.]+)\s*(GB|MB)/i);
    return m ? `${m[1]} ${m[2].toUpperCase()}` : '';
}

function extractLanguages(text) {
    const s = String(text || '').toLowerCase();
    const map = [
        { key: 'english', code: 'ENG' },
        { key: 'hindi', code: 'HIN' },
        { key: 'tamil', code: 'TAM' },
        { key: 'telugu', code: 'TEL' },
        { key: 'punjabi', code: 'PAN' },
        { key: 'urdu', code: 'URD' },
        { key: 'malayalam', code: 'MAL' },
        { key: 'kannada', code: 'KAN' },
        { key: 'marathi', code: 'MAR' },
        { key: 'bengali', code: 'BEN' },
        { key: 'japanese', code: 'JPN' },
        { key: 'korean', code: 'KOR' },
        { key: 'spanish', code: 'SPA' },
        { key: 'french', code: 'FRA' },
        { key: 'german', code: 'GER' }
    ];

    const detected = [];
    if (/dual|dual audio|hindi-english|english-hindi/i.test(s)) {
        detected.push('ENG', 'HIN');
    }

    for (const item of map) {
        if (s.includes(item.key) && !detected.includes(item.code)) {
            detected.push(item.code);
        }
    }

    return detected.length > 0 ? detected : ['ENG'];
}

function extractMediaMeta(text) {
    const s = String(text || '');
    const videoParts = [];
    const audioParts = [];

    if (/imax/i.test(s)) videoParts.push('IMAX');
    if (/dolby\s*vision|dovi/i.test(s)) videoParts.push('Dolby Vision');
    else if (/hdr10\+/i.test(s)) videoParts.push('HDR10+');
    else if (/hdr10/i.test(s)) videoParts.push('HDR10');
    else if (/hdr/i.test(s)) videoParts.push('HDR');

    if (/10bit|10\-bit/i.test(s)) videoParts.push('10-Bit');
    if (/hevc|x265|h265/i.test(s)) videoParts.push('HEVC');
    else if (/x264|h264/i.test(s)) videoParts.push('H.264');

    if (/truehd\s*7\.1/i.test(s)) audioParts.push('TrueHD 7.1');
    else if (/ddp\s*7\.1|dd\+\s*7\.1/i.test(s)) audioParts.push('DDP 7.1');
    else if (/ddp\s*5\.1|dd\+\s*5\.1/i.test(s)) audioParts.push('DDP 5.1');
    else if (/dd\s*5\.1|5\.1/i.test(s)) audioParts.push('DD 5.1');

    if (/atmos/i.test(s)) audioParts.push('Atmos');

    return {
        videoDetails: videoParts.join(' · '),
        audioDetails: audioParts.join(' · ')
    };
}

async function searchHicine(query) {
    const fetchQuery = async (q) => {
        try {
            const res = await fetch(`${API_BASE}/api/search/${encodeURIComponent(q)}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(4000),
            });
            const d = await res.json();
            return Array.isArray(d?.data) ? d.data : Array.isArray(d) ? d : [];
        } catch {
            return [];
        }
    };

    let items = await fetchQuery(query);
    const words = query.toLowerCase().split(/[^a-z0-9]+/i).filter((w) => w.length > 1);

    if (items.length < 3 && words.length > 1) {
        const simplified = words.join(' ');
        if (simplified !== query.toLowerCase()) {
            const extra = await fetchQuery(simplified);
            items = [...items, ...extra];
        }
    }

    const seen = new Set();
    return items.filter((it) => it?.record_id && !seen.has(it.record_id) && seen.add(it.record_id));
}

function rankMatches(results, { title, year, isTv }) {
    const norm = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
    const normTarget = norm(title);
    const targetWords = normTarget.split(/\s+/).filter((w) => w.length > 1);
    const targetYear = year ? parseInt(year, 10) : null;

    const scored = [];

    for (const rec of results) {
        if (!rec || !rec.record_id) continue;

        const recCats = String(rec.categories || '').toLowerCase();
        const recType = String(rec.contentType || '').toLowerCase();
        const recIsTv = recType === 'series' || recCats.includes('series');

        if (isTv && !recIsTv) continue;
        if (!isTv && recIsTv) continue;

        const rawTitle = rec.title || rec.name || '';
        const cleanRecTitle = norm(rawTitle.replace(/\((19\d{2}|20\d{2})\).*/, ''));

        let score = 0;
        if (cleanRecTitle === normTarget) {
            score += 100;
        } else if (cleanRecTitle.startsWith(normTarget) || normTarget.startsWith(cleanRecTitle)) {
            score += 65;
        } else if (cleanRecTitle.includes(normTarget) || normTarget.includes(cleanRecTitle)) {
            score += 45;
        } else if (targetWords.length > 0 && targetWords.every((w) => cleanRecTitle.includes(w))) {
            score += 35;
        } else {
            continue;
        }

        const titleYearMatch = rawTitle.match(/\b(19\d{2}|20\d{2})\b/);
        if (titleYearMatch && targetYear) {
            const y = parseInt(titleYearMatch[1], 10);
            if (Math.abs(y - targetYear) <= 1) {
                score += 50;
            } else {
                score -= 100;
            }
        } else if (targetYear) {
            const catYears = (recCats.match(/\b(19\d{2}|20\d{2})\b/g) || []).map((y) => parseInt(y, 10));
            if (catYears.includes(targetYear)) {
                score += 30;
            }
        }

        if (recCats.includes('hollywood')) score += 10;
        if (recCats.includes('dual audio')) score += 5;

        if (score > 0) {
            scored.push({ score, rec });
        }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.rec);
}

function detectCollection(categories, isTv) {
    const cats = String(categories || '').toLowerCase();
    if (cats.includes('bollywood') && cats.includes('series')) return 'bollywood_series';
    if (cats.includes('bollywood')) return 'bollywood_movies';
    if (cats.includes('anime')) return 'anime';
    return isTv ? 'hollywood_series' : 'hollywood_movies';
}

function extractTitleFromSeasonHeader(header) {
    const clean = String(header || '').replace(/^\[[^\]]*\]\s*/, '').trim();
    const m = clean.match(/^([^\(\n\r]+?)(?:\s*\((?:19\d{2}|20\d{2})\))?\s*Season\s*\d+/i);
    return m ? m[1].trim() : null;
}

function parseMovieTargets(linksField, expectedTitle = '') {
    const out = [];
    if (!linksField) return out;

    const lines = String(linksField).split(/\r?\n/);
    for (const line of lines) {
        const urlMatch = line.match(/https?:\/\/[^\s,]+/);
        if (!urlMatch) continue;

        const quality = extractQuality(line) || '1080p';
        const size = extractSize(line);
        const langs = extractLanguages(line);
        const meta = extractMediaMeta(line);

        out.push({
            workerUrl: urlMatch[0],
            quality,
            size,
            langs,
            expectedTitle,
            ...meta
        });
    }

    return out;
}

function parseSeriesTargets(seasonText, targetEpNum, expectedTitle = '') {
    const out = [];
    if (!seasonText) return out;

    const decoded = String(seasonText)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&nbsp;/g, ' ');

    const lines = decoded.split(/\r?\n/);
    const headerTitle = extractTitleFromSeasonHeader(lines[0] || '');
    if (headerTitle && expectedTitle && !isTitleCompatible(headerTitle, expectedTitle)) {
        return out;
    }

    const seasonHeaderLang = extractLanguages(lines[0] || '');

    for (const line of lines) {
        const epMatch = line.match(/episode\s*(\d+)\s*[:\-]?\s*(.*)/i);
        if (!epMatch) continue;

        const num = parseInt(epMatch[1], 10);
        if (num !== targetEpNum) continue;

        const content = epMatch[2] || '';
        const re = /(https?:\/\/[^\s,]+(?:https?:\/\/[^\s,]+)?)([\s\S]*?)(?=(?:https?:\/\/[a-z0-9.-]+\.workers\.dev|$))/gi;
        let m;

        while ((m = re.exec(content)) !== null) {
            const url = m[1].replace(/,.*$/, '').trim();
            const tail = m[2] || '';

            const quality = extractQuality(tail) || '1080p';
            const size = extractSize(tail);
            const meta = extractMediaMeta(tail || line);

            out.push({
                workerUrl: url,
                quality,
                size,
                langs: seasonHeaderLang,
                expectedTitle,
                ...meta
            });
        }
    }

    return out;
}

async function resolveWorker(target) {
    const { workerUrl, quality, size, langs, expectedTitle, videoDetails, audioDetails } = target;
    const qi = workerUrl.indexOf('?');
    if (qi < 0) return [];

    let base = workerUrl.slice(0, qi).replace(/\/+$/, '');
    const urlObj = new URL(workerUrl);
    const vcloud = urlObj.searchParams.get('vcloud');
    if (!vcloud) return [];

    let hostname = '';
    try {
        hostname = new URL(base).hostname.toLowerCase();
    } catch { }

    if (KNOWN_DEAD_WORKERS.has(hostname) || hostname.endsWith('.rukoy.workers.dev')) {
        base = FALLBACK_WORKER_BASE;
    }

    let data;
    try {
        const res = await fetch(`${base}/api/links?vcloud=${encodeURIComponent(vcloud)}`, {
            headers: HEADERS,
            signal: AbortSignal.timeout(15000),
        });
        data = await res.json();
    } catch { }

    if ((!data || !data.tokens) && base !== FALLBACK_WORKER_BASE) {
        try {
            const fbRes = await fetch(`${FALLBACK_WORKER_BASE}/api/links?vcloud=${encodeURIComponent(vcloud)}`, {
                headers: HEADERS,
                signal: AbortSignal.timeout(15000),
            });
            const fbData = await fbRes.json();
            if (fbData?.tokens) {
                data = fbData;
                base = FALLBACK_WORKER_BASE;
            }
        } catch { }
    }

    if (!data) {
        return [{
            url: workerUrl,
            host: 'Worker',
            serverLabel: 'Worker (Direct)',
            quality,
            size,
            audioLanguages: langs,
            videoDetails,
            audioDetails
        }];
    }

    if (data?.title && expectedTitle) {
        const releaseMatch = String(data.title).match(/^([^\n\r]+?)\s+(?:S\d+|(?:\d{4}))/i);
        const releaseTitle = releaseMatch ? releaseMatch[1].trim() : '';
        if (releaseTitle && !isTitleCompatible(releaseTitle, expectedTitle)) {
            return [];
        }
    }

    const tokens = data?.tokens;
    if (!tokens || typeof tokens !== 'object' || Object.keys(tokens).length === 0) {
        return [{
            url: workerUrl,
            host: 'Worker',
            serverLabel: 'Worker (Direct)',
            quality,
            size,
            audioLanguages: langs,
            videoDetails,
            audioDetails
        }];
    }

    const candidateKeys = ['fsl2', 'fsl', 'server1', 'pixel'];
    const activeKeys = candidateKeys.filter((k) => tokens[k]?.ts && tokens[k]?.sig);

    const resolvedStreams = [];
    const exactSize = (data?.size && String(data.size).trim()) || size;

    for (const k of activeKeys) {
        const tk = tokens[k];
        const goUrl = `${base}/go?type=${encodeURIComponent(k)}&vcloud=${encodeURIComponent(vcloud)}&ts=${encodeURIComponent(tk.ts)}&sig=${encodeURIComponent(tk.sig)}`;

        if (k === 'pixel') {
            try {
                const directRes = await fetch(goUrl, {
                    headers: { 'User-Agent': USER_AGENT, 'Range': 'bytes=0-0' },
                    signal: AbortSignal.timeout(15000),
                    redirect: 'manual',
                });
                const redirectedUrl = directRes.headers?.get('location') || directRes.url || '';
                const m = redirectedUrl.match(/^https?:\/\/(pixeldrain\.[a-z]+)\/(?:u|api\/file)\/([A-Za-z0-9]+)/);
                if (m) {
                    resolvedStreams.push({
                        url: `https://${m[1]}/api/file/${m[2]}`,
                        host: 'PixelDrain',
                        serverLabel: 'PixelDrain',
                        quality,
                        size: exactSize,
                        audioLanguages: langs,
                        videoDetails,
                        audioDetails
                    });
                }
            } catch { }
        } else {
            resolvedStreams.push({
                url: goUrl,
                host: 'vCloud',
                serverLabel: 'vCloud (R2)',
                quality,
                size: exactSize,
                audioLanguages: langs,
                videoDetails,
                audioDetails
            });
        }
    }

    return resolvedStreams;
}

export async function getStream(args) {
    const { id, s, e, sdk, title: initialTitle, year: initialYear } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const seasonNum = parseInt(s, 10) || 1;
    const epNum = parseInt(e, 10) || 1;

    const apiKey = resolveTmdbKey(args, sdk);
    const meta = await getTmdbMetadata(id, isTv, apiKey).catch(() => null);

    let searchTitle = initialTitle || meta?.title || '';
    let searchYear = initialYear || meta?.year || '';

    if (!searchTitle) {
        return null;
    }

    try {
        const searchResults = await searchHicine(searchTitle);
        if (!searchResults || searchResults.length === 0) {
            return null;
        }

        const candidates = rankMatches(searchResults, {
            title: searchTitle,
            year: searchYear,
            isTv
        });

        if (!candidates || candidates.length === 0) {
            return null;
        }

        let targets = [];
        for (const candidate of candidates) {
            let record = candidate;
            const needFetch = isTv
                ? !record[`season_${seasonNum}`]
                : !record.links;

            if (needFetch) {
                const collection = detectCollection(record.categories, isTv);
                try {
                    const detailRes = await fetch(`${API_BASE}/api/${collection}/${record.record_id}`, {
                        headers: HEADERS,
                        signal: AbortSignal.timeout(4000),
                    });
                    const detailData = await detailRes.json();
                    if (detailData && !detailData.error) {
                        record = { ...record, ...detailData };
                    }
                } catch { }
            }

            const candidateTargets = isTv
                ? parseSeriesTargets(record[`season_${seasonNum}`], epNum, searchTitle)
                : parseMovieTargets(record.links, searchTitle);

            if (candidateTargets && candidateTargets.length > 0) {
                targets = candidateTargets;
                break;
            }
        }

        if (!targets || targets.length === 0) {
            return null;
        }

        const qRank = { '2160p': 4, '1440p': 3, '1080p': 2, '720p': 1, '480p': 0 };
        targets.sort((a, b) => (qRank[b.quality] || 0) - (qRank[a.quality] || 0));

        const topTargets = targets.slice(0, 3);

        const resolvePromises = topTargets.map((target) =>
            resolveWorker(target).catch(() => [])
        );

        const resolvedBatches = await Promise.allSettled(resolvePromises);
        const allCandidates = resolvedBatches
            .map((r) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : []))
            .flat()
            .filter(Boolean);

        const seenUrls = new Set();
        const seenHostSize = new Set();
        const allUrls = [];

        for (const item of allCandidates) {
            if (!item?.url || seenUrls.has(item.url)) continue;
            seenUrls.add(item.url);

            const dedupKey = `${item.host}|${item.size || ''}|${item.quality}`;
            if (item.size && seenHostSize.has(dedupKey)) continue;
            if (item.size) seenHostSize.add(dedupKey);

            const serverLabel = item.serverLabel || 'Hicine';
            const quality = item.quality || 'Auto';
            const type = item.url.includes('.m3u8') ? 'hls' : 'mp4';

            allUrls.push({
                url: item.url,
                server: serverLabel,
                quality,
                type,
                headers: PLAYBACK_HEADERS,
            });
        }

        if (!allUrls.length) return null;

        return {
            url: allUrls[0].url,
            headers: allUrls[0].headers,
            allUrls,
        };
    } catch {
        return null;
    }
}
