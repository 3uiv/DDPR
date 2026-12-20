import { fetchJson, resolveImdbId, resolveTmdbKey } from '../utils/helpers.js';

function extractMovies(html) {
    const unescaped = html.replace(/\\\//g, '/');
    return [...unescaped.matchAll(/href="\/(?:movie|tv)\/detail\/(\d+)"[\s\S]*?class="film-name">([\s\S]*?)<\/h3>/g)]
        .map(([, id, name]) => ({ id, name: name.trim().replace(/&amp;/g, '&') }));
}

function formatA2title(title) {
    return title.toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export class FEB {
    constructor(ui) {
        this.ui = ui;
    }

    async fileShareList(shareKey, opts = {}) {
        const params = new URLSearchParams({ share_key: shareKey })
        if (opts.parent_id !== undefined) {
            params.set("parent_id", String(opts.parent_id));
        }

        const res = await fetch(
            `https://febbox.com/file/file_share_list?${params.toString()}`,
            {
                headers: {
                    "accept-language": "en"
                }
            }
        );
        const data = await res.json();

        if (data.msg !== "success" || data.code !== 1) {
            throw new Error("Failed to fetch file list from Febbox");
        }

        return data.data.file_list;
    }

    async fileInfo(shareKey, fid) {
        const res = await fetch(
            `https://www.febbox.com/file/file_info?fid=${fid}`,
            {
                headers: {
                    "accept-language": "en"
                },
                referrer: `https://www.febbox.com/share/${shareKey}`
            }
        );

        return res.json();
    }

    async video(shareKey, fid) {
        const res = await fetch("https://www.febbox.com/file/player", {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
                "accept-language": "en-US,en;q=0.5",
                "x-requested-with": "XMLHttpRequest",
                "sec-ch-ua":
                    '"Chromium";v="148", "Brave";v="148", "Not/A)Brand";v="99"',
                cookie: `ui=${this.ui}`
            },
            body: `fid=${fid}&share_key=${shareKey}`
        });
        const text = await res.text();

        const ossFidMatch = text.match(/\/\/oss_fid:(\w+)/);
        if (!ossFidMatch) {
            console.log("No oss_fid found in response text:", text);
            return [];
        }

        const sourcesMatch = text.match(/var sources = (\[[\s\S]*?\]);/);
        if (!sourcesMatch) {
            console.log("No sources found in response text:", text);
            return [];
        }

        return JSON.parse(sourcesMatch[1]);
    }
}

async function getMeta(tmdbId, isTv, apiKey) {
    const type = isTv ? "tv" : "movie";
    const url = `https://api.themoviedb.org/3/${type}/${tmdbId}?api_key=${apiKey}`;
    const res = await fetchJson(url);
    return {
        name: isTv ? res.name : res.title,
        year: isTv ? res.first_air_date?.split("-")[0] : res.release_date?.split("-")[0]
    }
}

export async function getStream(args) {
    const { id, s, e, sdk } = args || {};
    const isTv = s != null && e != null;
    const apiKey = resolveTmdbKey(args, sdk);
    const febUI = sdk?.febboxUiToken || null;

    if (!apiKey || !febUI) return null;

    const data = await getMeta(id, isTv, apiKey);
    const query = data.name;
    const yearParam = data.year;
    const type = isTv ? "tv" : "movie";

    let year = new Date(Date.now()).getFullYear();
    if (yearParam) {
        const parsedYear = parseInt(yearParam, 10);
        if (!isNaN(parsedYear)) {
            year = parsedYear;
        }
    }

    const feb = new FEB(febUI);

    return (async () => {
        try {
            const searchRes = await fetch("https://showbox.media/search/autocomplate2", {
                headers: {
                    "accept": "*/*",
                    "accept-language": "en-US,en;q=0.7",
                    "User-Agent": "\"Chromium\";v=\"148\", \"Brave\";v=\"148\", \"Not/A)Brand\";v=\"99\""
                },
                referrer: "https://www.showbox.media/",
                method: "POST",
                mode: "cors",
                body: `keyword=${encodeURIComponent(query).replaceAll(/%20/g, "+")}`,
            });
            const html = await searchRes.text();

            const data = extractMovies(html);
            let match = data.find((item) => item.name.toLowerCase() === query.toLowerCase());
            if (!match) {
                if (year) {
                    let attempt2Url = `https://showbox.media/${type}/${type[0]}-${formatA2title(query)}-${year}`;
                    let attempt2Url2 = `https://showbox.media/${type}/${type[0]}-${formatA2title(query)}-${year - 1}`;
                    const opt = {
                        headers: {
                            "accept": "*/*",
                            "accept-language": "en-US,en;q=0.7",
                            "user-agent": "\"Chromium\";v=\"148\", \"Brave\";v=\"148\", \"Not/A)Brand\";v=\"99\"",
                        },
                        referrer: "https://www.showbox.media/",
                        method: "GET",
                    };
                    let attempt2Res = await fetch(attempt2Url, opt);
                    if (!attempt2Res.ok) {
                        attempt2Res = await fetch(attempt2Url2, opt);
                    }
                    if (attempt2Res.ok) {
                        const attempt2Html = await attempt2Res.text();
                        const attempt2Match = attempt2Html.match(/\/(?:tv|movie)\/detail\/(\d+)/);
                        if (attempt2Match) {
                            match = { id: attempt2Match[1], name: query };
                        }
                    }
                } else {
                    return new Response(JSON.stringify({ error: "Autocomplete fail and Attempt-2 had no year" }), { status: 404 });
                }

                if (!match) {
                    return new Response(JSON.stringify({ error: "No matching movie or show found" }), { status: 404 });
                }
            }

            const shareLinkRes = await fetch(`https://www.showbox.media/index/share_link?id=${match.id}&type=${type === "movie" ? 1 : 2}`);
            const shareLinkData = await shareLinkRes.json();
            const shareKey = shareLinkData.data.link.split("/").pop();

            let files = await feb.fileShareList(shareKey);
            if (type === "tv") {
                const seasonFolder = files.find((v) => {
                    if (!v.is_dir) return false;
                    return v.file_name.toLowerCase() === `season ${s}`;
                });
                if (!seasonFolder) {
                    return new Response(JSON.stringify({ error: "Season not found" }), { status: 404 });
                }

                const episodeFiles = await feb.fileShareList(shareKey, { parent_id: seasonFolder.fid });

                const regex = new RegExp(`[Ss]0*${s}[Ee]0*${e}(?!\\d)`);
                files = episodeFiles.filter((file) => {
                    if (file.is_dir) return false;
                    return regex.test(file.file_name);
                });
            }

            const preferredLabels = ["ORG", "AUTO", "4K", "1080", "720", "480", "360"];

            const results = await Promise.all(
                files.map(async (file) => {
                    const sourcesRaw = (await feb.video(shareKey, file.fid));

                    const sources = sourcesRaw
                        .filter((s) => !s.label.toLowerCase().includes("audio"))
                        .sort((a, b) => {
                            const aIndex = preferredLabels.findIndex(label => a.label.toUpperCase().includes(label));
                            const bIndex = preferredLabels.findIndex(label => b.label.toUpperCase().includes(label));
                            return (aIndex === -1 ? Number.POSITIVE_INFINITY : aIndex) - (bIndex === -1 ? Number.POSITIVE_INFINITY : bIndex);
                        });

                    return sources.map((s) => ({ type: 'hls', server: `${file.file_name}`, url: s.file, quality: s.label }));
                })
            );

            return results.length === 0 ? null : {
                allUrls: results.flat()
            }
        } catch (error) {
            console.error("Error fetching from Febbox:", error);
            return null;
        }
    })();
}