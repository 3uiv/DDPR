import { getUA, resolveImdbId } from './utils/helpers.js';

const SUBTITLE_BASES = [
    'https://sub.vdrk.site/v1',
    'https://sub.vdrk.site/v2',
    'https://opensubtitles-v3.strem.io'
];

export async function fetchSubtitles(paths = []) {
    try {
        const results = await Promise.all(
            paths.map(async ({ base, path }) => {
                try {
                    const res = await fetch(`${base}${path}`, {
                        headers: { 'User-Agent': getUA() },
                        signal: AbortSignal.timeout(6000),
                    });

                    if (!res.ok) {
                        res.body?.cancel();
                        return [];
                    }

                    const data = await res.json();

                    if (base.includes('/v2')) {
                        return Array.isArray(data)
                            ? data.map(x => ({
                                label: x.label,
                                file: x.file || x.url,
                                type: 'vtt',
                                source: 'v2'
                            }))
                            : [];
                    }

                    if (base.includes('opensubtitles-v3.strem.io')) {
                        if (!Array.isArray(data?.subtitles)) return [];
                        return data.subtitles.map(sub => {
                            if (!sub?.url) return null;
                            const isSrt = sub.url.toLowerCase().endsWith('.srt');
                            return {
                                label: sub.lang ? sub.lang.toUpperCase() : 'OpenSubtitles',
                                file: sub.url,
                                type: isSrt ? 'srt' : 'vtt',
                                source: 'opensubtitles'
                            };
                        }).filter(Boolean);
                    }

                    const v1 = Array.isArray(data) ? data : [];
                    return v1.map(x => ({
                        label: x.label,
                        file: x.file || x.url,
                        type: 'vtt',
                        source: 'v1'
                    }));
                } catch {
                    return [];
                }
            })
        );

        return results.flat();
    } catch {
        return [];
    }
}

export async function getSubPathsMovie(id) {
    const imdbId = await resolveImdbId(id, false);
    return [
        { base: SUBTITLE_BASES[0], path: `/movie/${id}` },
        { base: SUBTITLE_BASES[1], path: `/movie/${id}` },
        { base: SUBTITLE_BASES[2], path: `/subtitles/movie/${imdbId}.json` }
    ];
}

export async function getSubPathsTv(id, season, episode) {
    const imdbId = await resolveImdbId(id, true);
    return [
        { base: SUBTITLE_BASES[0], path: `/tv/${id}/${season}/${episode}` },
        { base: SUBTITLE_BASES[1], path: `/tv/${id}/${season}/${episode}` },
        { base: SUBTITLE_BASES[2], path: `/subtitles/series/${imdbId}:${season}:${episode}.json` }
    ];
}

export { SUBTITLE_BASES };
