import { fetchJson, fetchText } from '../utils/helpers.js';

const API_URL = 'https://raw.githubusercontent.com/Watchout2025/api/refs/heads/main/hls/';
const HEADERS = {
    Origin: 'https://vidout.pages.dev',
    Referer: 'https://vidout.pages.dev',
};

export async function getStream(args) {
    const { id, s, e } = args || {};
    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';

    const targetUrl = isTv
        ? `${API_URL}tv/${id}/S${s}.json`
        : `${API_URL}movie/${id}`;

    if (type === 'movie') {
        const data = await fetchText(targetUrl).catch(() => null);
        if (!data || !data.includes('://')) return null;

        const streamUrl = data.trim();
        const isHls = streamUrl.includes('.m3u8') || streamUrl.includes('.txt') || streamUrl.includes('master') || !streamUrl.includes('.mp4');
        const allUrls = [{
            url: streamUrl,
            server: 'Watchout - Direct',
            quality: 'Auto',
            type: isHls ? 'hls' : 'mp4',
            headers: HEADERS,
        }];

        return {
            url: streamUrl,
            headers: HEADERS,
            allUrls,
        };
    } else {
        let data = await fetchJson(targetUrl).catch(() => null);
        if (!data) {
            data = await fetchJson(`${API_URL}tv/${id}/s${s}.json`).catch(() => null);
        }
        const streamUrl = data?.[String(e)] || null;
        if (!streamUrl) return null;

        const isHls = streamUrl.includes('.m3u8') || streamUrl.includes('.txt') || streamUrl.includes('master') || !streamUrl.includes('.mp4');
        const allUrls = [{
            url: streamUrl,
            server: 'Watchout - Direct',
            quality: 'Auto',
            type: isHls ? 'hls' : 'mp4',
            headers: HEADERS,
        }];

        return {
            url: streamUrl,
            headers: HEADERS,
            allUrls,
        };
    }
}