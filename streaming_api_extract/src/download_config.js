import { SOURCE_MAP } from './config.js';

export const DOWNLOAD_KEYS = [
    '02movie',
    '111477',
    'streamrip',
    'vegamovies'
];

export const DOWNLOADS = DOWNLOAD_KEYS
    .map(key => SOURCE_MAP[key])
    .filter(Boolean)
    .map(cfg => ({
        key: cfg.key,
        label: cfg.label,
        sourceFile: cfg.sourceFile,
        timeout: cfg.timeout,
        retries: cfg.retries,
        disabled: Boolean(cfg.disabled),
    }));

export const DOWNLOAD_MAP = Object.fromEntries(DOWNLOADS.map(d => [d.key, d]));
export default DOWNLOADS;