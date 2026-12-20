import {
    cleanTitle,
    decodeHtml,
    extractAnchors,
    formatStreamResult,
    getTmdbMetadata,
    resolveTmdbKey,
    stripTags,
    USER_AGENT,
} from '../utils/helpers.js';

const BASE_URL = 'https://www.levidia.ch';

function getOriginJar(jars, url) {
    const origin = new URL(url).origin;
    let jar = jars.get(origin);
    if (!jar) {
        jar = new Map();
        jars.set(origin, jar);
    }
    return jar;
}

function captureCookies(res, jars, url) {
    try {
        const jar = getOriginJar(jars, url);
        const raw = typeof res.headers.getSetCookie === 'function'
            ? res.headers.getSetCookie()
            : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
        for (const entry of raw) {
            const pair = String(entry).split(';')[0].trim();
            const eq = pair.indexOf('=');
            if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
        }
    } catch { }
}

function captureJsCookies(html, jars, url) {
    if (!html) return;
    try {
        const jar = getOriginJar(jars, url);
        const re = /_3chk\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g;
        let m;
        while ((m = re.exec(html)) !== null) {
            jar.set(m[1], m[2]);
        }
    } catch { }
}

function cookieHeader(jars, url) {
    try {
        const jar = jars.get(new URL(url).origin);
        if (!jar || !jar.size) return '';
        return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    } catch {
        return '';
    }
}

async function fetchFollow(url, jars, extraHeaders = {}, options = {}) {
    let currentUrl = url;
    let method = options.method || 'GET';
    let body = options.body;
    const timeout = options.timeout || 10000;

    for (let hop = 0; hop < 8; hop++) {
        const cookie = cookieHeader(jars, currentUrl);
        const res = await fetch(currentUrl, {
            method,
            redirect: 'manual',
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                ...(cookie ? { Cookie: cookie } : {}),
                ...extraHeaders,
            },
            ...(body !== undefined ? { body } : {}),
            signal: AbortSignal.timeout(timeout),
        });

        captureCookies(res, jars, currentUrl);

        if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location');
            if (!loc) return { res, url: currentUrl, text: '' };
            const nextUrl = new URL(loc, currentUrl).href;
            extraHeaders = { ...extraHeaders, Referer: currentUrl };
            currentUrl = nextUrl;
            method = 'GET';
            body = undefined;
            continue;
        }

        const text = await res.text();
        captureJsCookies(text, jars, currentUrl);
        return { res, url: currentUrl, text };
    }

    return null;
}

function parseSearchResults(html, baseUrl) {
    const items = [];
    const seen = new Set();

    const liRe = /<li\b[^>]*class=["'][^"']*\bmlist\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
    let m;
    while ((m = liRe.exec(html)) !== null) {
        const block = m[1];
        const linkMatch =
            block.match(/<div\b[^>]*class=["'][^"']*\bmainlink\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i) ||
            block.match(/<a\b[^>]*href=["']([^"']+(?:movie|tv-show)\.php\?watch=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
        if (!linkMatch) continue;

        const href = new URL(decodeHtml(linkMatch[1]), baseUrl).href;
        const label = decodeHtml(stripTags(linkMatch[2])).replace(/\s+/g, ' ').trim();
        if (!href || !label || seen.has(href)) continue;
        seen.add(href);
        items.push({ href, label });
    }

    if (!items.length) {
        for (const a of extractAnchors(html, baseUrl)) {
            const label = decodeHtml(a.title || a.text || '').replace(/\s+/g, ' ').trim();
            if (!a.href || !label || seen.has(a.href)) continue;
            seen.add(a.href);
            items.push({ href: a.href, label });
        }
    }

    return items;
}

function scoreCandidate(candidate, titles, targetYear, isTv) {
    const href = candidate.href || '';
    if (isTv && !/tv-show\.php\?watch=/i.test(href)) return -1;
    if (!isTv && !/movie\.php\?watch=/i.test(href)) return -1;

    const rawLabel = candidate.label || '';
    if (!rawLabel) return -1;

    const yearMatch = rawLabel.match(/\b((?:19|20)\d{2})\b/);
    const candYear = yearMatch ? parseInt(yearMatch[1], 10) : null;
    const cleanLabel = rawLabel
        .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
        .replace(/^watch\s+/i, '')
        .trim();

    const candNorm = cleanTitle(cleanLabel);
    if (!candNorm) return -1;

    let score = -1;
    for (const t of titles) {
        const tn = cleanTitle(t);
        if (!tn) continue;
        if (candNorm === tn) score = Math.max(score, 100);
        else if (candNorm.startsWith(tn) || tn.startsWith(candNorm)) score = Math.max(score, 60);
        else if (candNorm.includes(tn) || tn.includes(candNorm)) score = Math.max(score, 30);
    }

    if (score < 0) return -1;

    if (!isTv && targetYear && candYear) {
        const diff = Math.abs(candYear - Number(targetYear));
        if (diff === 0) score += 40;
        else if (diff === 1) score += 15;
        else score -= 35;
    }

    return score;
}

function findEpisodeUrl(html, showUrl, s, e) {
    const anchors = extractAnchors(html, showUrl);
    const epRe = new RegExp(`(?:s0*${s}[^a-z0-9]*e0*${e}|\\b0*${s}x0*${e}|season[^\\d]*0*${s}[^\\d]+episode[^\\d]*0*${e})(?!\\d)`, 'i');

    for (const a of anchors) {
        if (!/(?:tv-episode|episode)\.php/i.test(a.href) && !/watch=/i.test(a.href)) continue;
        if (epRe.test(a.href) || epRe.test(a.text) || epRe.test(a.title)) {
            return a.href;
        }
    }

    return null;
}

function extractWootlyGoLinks(html, pageUrl) {
    const links = [];
    const seen = new Set();
    const liRe = /<li\b[^>]*class="[^"]*\bxxx0\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
    let m;

    while ((m = liRe.exec(html)) !== null) {
        const block = m[1];
        if (!/wootly/i.test(block) && !/video-hosts\.php\?h=15\b/i.test(block)) continue;
        const goMatch = block.match(/href=["']([^"']*go\.php\?url=[^"']+)["']/i);
        if (!goMatch?.[1]) continue;
        const full = new URL(decodeHtml(goMatch[1]), pageUrl).href;
        if (seen.has(full)) continue;
        seen.add(full);
        const qMatch = block.match(/class="[^"]*\bxxx3\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        const quality = qMatch ? stripTags(qMatch[1]).trim() : '';
        links.push({ url: full, quality });
    }

    return links;
}

function extractQualityFromUrl(url, fallback) {
    const s = String(url || '');
    const m = s.match(/\b(2160p|1440p|1080p|720p|480p|360p|4k)\b/i);
    if (m) return m[1].toLowerCase() === '4k' ? '2160p' : m[1].toLowerCase();
    return fallback || 'Auto';
}

function extractWootlyEmbedFromHtml(html, baseUrl) {
    if (!html) return null;
    const iframeMatch = html.match(/<iframe[^>]+src=["']([^"']*wootly\.ch\/e\/[^"']+)["']/i);
    if (iframeMatch?.[1]) {
        return new URL(decodeHtml(iframeMatch[1]), baseUrl).href;
    }
    return null;
}

function extractHiddenForm(html, pageUrl) {
    const formMatch = html.match(/<form\b([^>]*)>([\s\S]*?)<\/form>/i);
    if (!formMatch) return null;
    const attrs = formMatch[1];
    const body = formMatch[2];
    if (!/method\s*=\s*["']?post["']?/i.test(attrs)) return null;
    const actionMatch = attrs.match(/action\s*=\s*["']([^"']*)["']/i);
    const actionUrl = actionMatch?.[1] ? new URL(decodeHtml(actionMatch[1]), pageUrl).href : pageUrl;

    const params = new URLSearchParams();
    const inputRe = /<input\b([^>]+)>/gi;
    let im;
    while ((im = inputRe.exec(body)) !== null) {
        const nameMatch = im[1].match(/name\s*=\s*["']([^"']+)["']/i);
        if (!nameMatch?.[1]) continue;
        const valMatch = im[1].match(/value\s*=\s*["']([^"']*)["']/i);
        params.set(nameMatch[1], valMatch ? decodeHtml(valMatch[1]) : '');
    }

    if (![...params.keys()].length) {
        params.set('qdfx', '1');
    }

    return { actionUrl, params };
}

async function resolveWootlyGoLink(goItem, watchUrl, jars) {
    try {
        const step1 = await fetchFollow(goItem.url, jars, { Referer: watchUrl }, { timeout: 10000 });
        if (!step1?.res?.ok || !step1.text) return null;

        let embedUrl = /wootly\.ch\/e\//i.test(step1.url)
            ? step1.url
            : extractWootlyEmbedFromHtml(step1.text, step1.url);
        let embedHtml = /wootly\.ch\/e\//i.test(step1.url) ? step1.text : '';
        let embedReferer = step1.url;

        if (!embedUrl) {
            const form = extractHiddenForm(step1.text, step1.url);
            if (form) {
                const postRes = await fetchFollow(
                    form.actionUrl,
                    jars,
                    {
                        Referer: step1.url,
                        Origin: new URL(step1.url).origin,
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    {
                        method: 'POST',
                        body: form.params.toString(),
                        timeout: 10000,
                    }
                );
                if (postRes?.res?.ok && postRes.text) {
                    embedReferer = postRes.url;
                    if (/wootly\.ch\/e\//i.test(postRes.url)) {
                        embedUrl = postRes.url;
                        embedHtml = postRes.text;
                    } else {
                        embedUrl = extractWootlyEmbedFromHtml(postRes.text, postRes.url);
                    }
                }
            }
        }

        if (!embedUrl) return null;

        if (!embedHtml) {
            const embedRes = await fetchFollow(embedUrl, jars, { Referer: embedReferer }, { timeout: 10000 });
            if (!embedRes?.res?.ok || !embedRes.text) return null;
            embedUrl = embedRes.url;
            embedHtml = embedRes.text;
        }

        if (!/\btk\s*=/.test(embedHtml)) {
            const embedForm = extractHiddenForm(embedHtml, embedUrl);
            if (embedForm) {
                const postEmbedRes = await fetchFollow(
                    embedForm.actionUrl,
                    jars,
                    {
                        Referer: embedUrl,
                        Origin: new URL(embedUrl).origin,
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    {
                        method: 'POST',
                        body: embedForm.params.toString(),
                        timeout: 10000,
                    }
                );
                if (postEmbedRes?.res?.ok && postEmbedRes.text) {
                    embedUrl = postEmbedRes.url;
                    embedHtml = postEmbedRes.text;
                }
            }
        }

        const vd = embedHtml.match(/\bvd\s*=\s*["']([^"']+)["']/)?.[1];
        const tk = embedHtml.match(/\btk\s*=\s*["']([^"']+)["']/)?.[1];
        if (!vd || !tk) return null;

        const embedOrigin = new URL(embedUrl).origin;
        const wootCookie = cookieHeader(jars, embedUrl);

        const grabRes = await fetch(
            `${embedOrigin}/grabm?t=${encodeURIComponent(tk)}&id=${encodeURIComponent(vd)}`,
            {
                headers: {
                    'User-Agent': USER_AGENT,
                    Accept: '*/*',
                    Referer: embedUrl,
                    ...(wootCookie ? { Cookie: wootCookie } : {}),
                },
                signal: AbortSignal.timeout(10000),
            }
        );
        captureCookies(grabRes, jars, embedUrl);
        if (!grabRes.ok) return null;

        const sourceUrl = (await grabRes.text()).trim();
        if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) return null;

        let finalUrl = sourceUrl;
        try {
            const srcCookie = cookieHeader(jars, sourceUrl);
            const redirRes = await fetch(sourceUrl, {
                method: 'GET',
                redirect: 'manual',
                headers: {
                    'User-Agent': USER_AGENT,
                    Range: 'bytes=0-0',
                    Referer: embedUrl,
                    ...(srcCookie ? { Cookie: srcCookie } : {}),
                },
                signal: AbortSignal.timeout(8000),
            });
            const loc = redirRes.headers.get('location');
            if (loc && /^https?:\/\//i.test(loc)) {
                finalUrl = loc;
            }
            redirRes.body?.cancel().catch(() => { });
        } catch { }

        const quality = extractQualityFromUrl(finalUrl, goItem.quality);
        const type = finalUrl.includes('.m3u8')
            ? 'hls'
            : finalUrl.includes('.mpd')
                ? 'dash'
                : 'mp4';

        return {
            url: finalUrl,
            server: `LeVidia - Wootly (${quality})`,
            quality,
            type,
            headers: {
                'User-Agent': USER_AGENT,
                Referer: `${embedOrigin}/`,
                Origin: embedOrigin,
            },
        };
    } catch {
        return null;
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);

    try {
        const meta = await getTmdbMetadata(id, isTv, apiKey);
        const titles = meta?.titles?.length ? meta.titles : (meta?.title ? [meta.title] : []);
        if (!titles.length) return null;

        const jars = new Map();
        let bestCandidate = null;
        let bestScore = -1;

        for (const query of titles.slice(0, 3)) {
            const searchRes = await fetchFollow(
                `${BASE_URL}/search.php?q=${encodeURIComponent(query)}`,
                jars,
                { Referer: `${BASE_URL}/` },
                { timeout: 10000 }
            );
            if (!searchRes?.res?.ok || !searchRes.text) continue;

            const candidates = parseSearchResults(searchRes.text, BASE_URL);
            for (const cand of candidates) {
                const sc = scoreCandidate(cand, titles, meta?.year, isTv);
                if (sc > bestScore) {
                    bestScore = sc;
                    bestCandidate = cand;
                }
            }
            if (bestScore >= 100) break;
        }

        if (!bestCandidate?.href) return null;

        let watchUrl = bestCandidate.href;
        let watchHtml = '';

        const firstPage = await fetchFollow(watchUrl, jars, { Referer: `${BASE_URL}/` }, { timeout: 10000 });
        if (!firstPage?.res?.ok || !firstPage.text) return null;
        watchUrl = firstPage.url;
        watchHtml = firstPage.text;

        if (isTv) {
            const epUrl = findEpisodeUrl(watchHtml, watchUrl, s, e);
            if (!epUrl) return null;
            const epPage = await fetchFollow(epUrl, jars, { Referer: watchUrl }, { timeout: 10000 });
            if (!epPage?.res?.ok || !epPage.text) return null;
            watchUrl = epPage.url;
            watchHtml = epPage.text;
        }

        const goLinks = extractWootlyGoLinks(watchHtml, watchUrl).slice(0, 3);
        if (!goLinks.length) return null;

        const resolved = await Promise.allSettled(
            goLinks.map(item => resolveWootlyGoLink(item, watchUrl, jars))
        );

        const allUrls = [];
        const seen = new Set();

        for (const r of resolved) {
            if (r.status !== 'fulfilled' || !r.value?.url || seen.has(r.value.url)) continue;
            seen.add(r.value.url);
            allUrls.push(r.value);
        }

        if (!allUrls.length) return null;

        return formatStreamResult(allUrls);
    } catch {
        return null;
    }
}