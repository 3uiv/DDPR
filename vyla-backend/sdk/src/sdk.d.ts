export interface SourceConfig {
    key: string;
    label: string;
    sourceFile: string;
    proxyParam: string;
    timeout: number;
    jitter: number;
    retries: number;
    multiUrl: boolean;
    skipProxy?: boolean;
    cdnHeaders?: {
        pattern: RegExp;
        headers: {
            Referer: string;
            Origin: string;
        };
    }[];
    skipVerify?: boolean;
    verifyHeaders?: boolean;
    disabled?: boolean;
    sourcesTimeout?: number;
    requiresFlare?: boolean;
}

export interface ProbeResult {
    ok: boolean;
    ms: number | null;
}

export interface StreamResult {
    url: string;
    headers: {
        "User-Agent": string;
        Referer: string;
        Origin: string;
        [key: string]: string;
    };
    server: string;
    quality: string;
    type: "mp4" | "hls";
    skipVerify?: boolean;
    skipProxy?: boolean;
}

export interface DownloadResult {
    url: string;
    quality: string;
    size: number | null;
    type: "mkv";
    active: boolean;
}

export interface SubtitleResult {
    label: string;
    file: string;
    type: "vtt" | "srt";
    source: string;
}

export type ProbeAllResult = Record<string, ProbeResult>;

export interface VylaSDKOptions {
    tmdbApiKey?: string;
    febboxUiToken?: string;
    penguManifest?: string;
}

export default class VylaSDK {
    tmdbApiKey?: string;
    febboxUiToken?: string;
    penguManifest?: string;

    constructor(options?: VylaSDKOptions);

    getSources(excludeDisabled?: boolean): SourceConfig[];

    probeAllSources(): Promise<ProbeAllResult>;

    probeSource(key: string): Promise<ProbeResult>;

    getStream(
        key: string,
        id: string | number,
        s?: number | null,
        e?: number | null,
        clientIP?: string | null
    ): Promise<StreamResult | { allUrls: StreamResult[] }>;

    getSubtitles(
        id: string | number,
        s?: number | null,
        e?: number | null
    ): Promise<SubtitleResult[]>;

    getDownloads(
        id: string | number,
        s?: number | null,
        e?: number | null
    ): Promise<DownloadResult[]>;
}