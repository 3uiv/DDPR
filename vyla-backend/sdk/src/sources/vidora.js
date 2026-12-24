import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { formatStreamResult, getTmdbMetadata, USER_AGENT } from '../utils/helpers.js';

const VIDORA_ORIGIN = 'https://vidora.ac';
const STREAM_BASE = 'https://stream.hls.lol';
const SILVIA_BASE = 'https://it.hls.lol/resolve';
const SELENE_BASE = 'https://dash.hls.lol/resolve';
const VELORA_BASE = 'https://pal.hls.lol/fs/embed';
const APHRODITE_BASE = 'https://cdn.hls.lol';
const APHRODITE_WASM_URL = 'https://vidora.ac/player/assets/rt9f2-DVYXAtYK.wasm';
const APHRODITE_LX = new Uint8Array([-0x1909 + 0xf61 + 0xa9b, -0x1 * -0x11bf + -0x9fe * 0x3 + 0xd05, -0x5f * -0x20 + 0x3a1 * 0x7 + -0x246f, -0x290 * 0xf + 0x192 * -0x1 + 0xd84 * 0x3, -0xacc * -0x1 + -0x1 * -0x52f + -0xfca, -0x11 * -0x17d + 0x1144 + 0xa * -0x433, -0x1742 + 0x189 * -0x3 + -0x59 * -0x51, 0x1c59 + -0x1 * -0x4ff + 0x112 * -0x1f, -0x22eb + 0x185a + 0xb78, -0xa9 + 0x7ad + -0x6a7 * 0x1, -0x221c + -0x186c + -0x3f3 * -0xf, -0x240f + -0x215f + 0x4655, -0x4af + 0xc42 + 0x2 * -0x394, 0xc * 0x56 + 0x1 * -0x1bfd + -0xf * -0x19c, 0x1 * -0xfda + -0xd * 0x207 + 0x2ac1, -0x19 * 0x3e + -0xa56 + 0x1088, 0x5 * -0x73d + -0x12c8 + 0x37f2, -0x2083 + -0xa0e + -0x1 * -0x2b2b, -0x74 * -0x1f + -0xcb4 + -0x1 * 0x12b, -0x2467 + 0x915 + 0x1b5e, 0xcb * -0x2a + -0x32b + 0x2540, -0x4a3 * -0x7 + 0x2640 + -0x45c4, 0x25f7 + -0x1b3a + -0xa56, 0xafb * -0x3 + 0x151a + -0x639 * -0x2, -0x33c + -0x10f4 + 0x14d7, 0x1cc + 0x1 * 0x1bd7 + 0x60 * -0x4f, -0x31c + 0x2310 + 0x28 * -0xc9, -0x8ea + 0x17f9 * 0x1 + 0x1 * -0xee4, 0x1 * 0x1e97 + 0x1a6 + 0x1f7e * -0x1, 0x26e1 + 0x43f + -0x2aa7, -0x7fe + 0x1c56 + -0x142d, -0x6 * -0x631 + -0x60f * 0x5 + -0x112 * 0x6, 0x24f3 + -0x11b + -0x2395 * 0x1, 0x1 * -0x1aab + -0x2c9 * -0x2 + 0x1563, -0x119e + -0x2 * -0x1253 + 0x60d * -0x3, -0xa9 * -0x35 + 0x11ab + -0x1 * 0x33d7, -0x563 * 0x3 + -0xcaf + 0x1d39, 0x1400 + 0xd3f * -0x2 + 0x754, -0xeb + 0x10c3 + 0x2 * -0x7cf, -0x1c1 * 0x7 + -0x6 * 0xb5 + 0x10ea, -0x37 * 0x1f + -0x734 * 0x3 + 0x1cdf, -0x6 + -0x10fb + 0x1112, 0x20c6 + -0x22cc * 0x1 + 0x16 * 0x1b, 0x1b18 + -0x5d2 * -0x1 + 0x1 * -0x20d7, -0x670 + 0x119a + 0x1 * -0xa41, -0x24b9 + -0x1 * -0x10 + 0xb * 0x369, -0xc92 * -0x1 + 0x2 * -0x739 + 0x1ea, 0x1 * -0x95d + -0x1a4a + 0x2437, 0x2573 + 0x2685 * -0x1 + 0x15a, -0x7db * -0x3 + -0x278 + -0x14c1, -0x118f + 0x26d8 + -0x1453, -0x722 + -0x23c1 + 0x2b1a, 0xf07 * -0x1 + -0x386 + 0x12a0, 0x14b * 0xf + 0x1a28 + -0x2cc2, 0x17a * -0x6 + -0x513 + 0xe6b * 0x1, 0x6 * -0x33 + 0xec1 + -0xd89, -0x1397 + 0x2 * 0x371 + -0x33e * -0x4, -0xbce + -0x49 * 0x7f + -0x121 * -0x2b, 0x204 + -0x1b6c + 0x199a, 0x3b1 + 0x84 + -0x29 * 0x17, -0x1f0f * -0x1 + 0x166e + -0x348e, -0x7d * 0x34 + -0x2 * 0xeed + 0xc * 0x49f, -0x1ea6 + 0x1fdd + -0xaa * 0x1, 0x2350 + 0xf0f * -0x2 + -0x51b, -0xe4e + 0x20d8 * -0x1 + 0x3012, 0x78 * -0x21 + -0x158b + -0x2 * -0x12fa, -0x6b * -0x5b + -0x14d2 + -0x103c, 0x25b5 + 0x1105 + 0x427 * -0xd, 0x4 * 0x278 + -0x223 + -0x7ba * 0x1, 0xd91 + -0x202a + 0x138d, 0x202b + -0xa04 * -0x2 + -0x3403, -0x2c * 0x60 + -0x46 * -0x53 + 0x7 * -0xc1, 0x2689 + -0x3 * 0x3 + -0x259f, -0x6 * -0x52a + 0xc70 + 0x7 * -0x62b, -0xc07 * -0x1 + -0x26 * -0x8d + -0x206e, -0x2456 + -0x5 * -0x3c9 + -0x8cc * -0x2, -0x1763 + -0xb5 * -0x29 + 0x4b3 * -0x1, 0x4f * -0x65 + 0x1f1 * -0xf + 0x3cd5, 0x172a + -0x28 * 0x8f + -0x15 * 0x1, -0x741 * -0x3 + -0x1069 + -0x517, -0x58a + -0x1 * -0x17c9 + 0x1 * -0x11b3, -0x28d * -0xc + 0x2152 + -0x3f96, 0x16be + 0x2ea * -0xb + 0x9b9, 0x8b * -0x1 + 0x16f1 + 0xb * -0x1ff, -0x251b + -0xaf3 * 0x2 + -0x11 * -0x37d, -0x1 * 0x1e95 + 0x3c6 + -0x1b6f * -0x1, 0x16b8 + -0x116c + 0x18f * -0x3, 0x1 * -0xe57 + 0x53 * 0x16 + 0x6a * 0x13, 0xc60 + -0x1232 + -0x79 * -0xd, -0x262a + 0x6b6 + 0x2044, -0x1de1 + -0x253b * 0x1 + -0x4406 * -0x1, -0x2498 + -0x23c4 + -0x281 * -0x1d, 0xe41 + -0x1 * -0x5df + -0x1 * 0x13af, -0xc22 * 0x2 + 0x192b * -0x1 + 0x31a7, -0xf8b * 0x1 + -0x1775 + 0xd29 * 0x3, 0x1063 + 0x8 * -0x45a + -0x1 * -0x135a, 0x73 + -0x191 * 0xb + -0x72 * -0x27, 0x3cb * 0x3 + -0x25b * 0xd + -0xe5 * -0x16, 0x813 * 0x1 + 0x1d3 * -0x3 + 0x202 * -0x1, 0x12bd + -0x1 * 0x20d5 + -0x112 * -0xe, -0xbff + -0x53 * -0x2c + 0x7 * -0x2f, -0x1 * -0x2033 + 0x2570 + -0x1 * 0x44b1, -0x1 * -0xb20 + 0x1 * 0x1919 + -0x7c * 0x4a, -0x1bca * -0x1 + 0xb0 + -0x1b92, -0x71 * 0x55 + 0xa4f * -0x1 + 0x3028, -0x3b * 0x13 + -0x402 + 0x8ea, -0x4 * -0x493 + -0xa51 * 0x2 + -0x76 * -0x7, 0x7b * -0x9 + -0x24bd + 0x299d, -0x1 * 0x1b6b + 0xd * 0x2bd + -0x107 * 0x7, -0xb * -0x347 + -0x1c65 + -0x751, -0xa3f + 0x1eee + -0x13dc, -0x21e + 0x25a3 + -0x22b9, -0x2524 + 0x13cc + 0x1193, 0xa1f + -0x179f + 0xe6a, -0x4b1 * 0x7 + -0x1 * -0x173b + -0x5 * -0x1f3, -0x15 * -0x5e + -0x26fb + 0x43 * 0x7b, -0x1 * -0x1a1a + 0x23a1 + -0x3 * 0x144d, -0x659 + -0x7 * 0x2e1 + 0x1b41, -0x3c9 + -0x2098 + 0x246d, 0xf58 + -0xa43 + -0x503, 0x8db + 0x1 * -0x24df + 0x1ca6, -0x1 * 0x1acd + 0x57 * 0x51 + 0xe * 0x1, 0x151b + 0x1fbe + 0x1 * -0x34b7, 0x991 + 0x1f89 + -0x28f4, 0x1 * 0x15ce + 0x27 * -0x73 + 0x77 * -0x8, -0x80b + 0x53 * 0x59 + -0x13f0, -0x164a + -0x1084 + 0x26ef, -0x8 * 0xc1 + -0xe * 0x1c + 0x7f6, 0x1ee1 + 0x33d * 0x1 + 0x2170 * -0x1, 0x3 * -0xbcb + 0x6 * -0x4fc + 0x421f * 0x1, -0x71 * -0x25 + 0x1 * 0x1a0c + 0x14 * -0x219, 0x13a4 + 0x9a8 + 0x989 * -0x3, -0x1578 + -0x35 * -0x5b + 0x94 * 0x6, -0x1 * -0x15c5 + 0x3d * -0x35 + -0x7 * 0x143, 0x1765 + 0x2202 + -0x1c8c * 0x2, -0xe96 * 0x1 + -0x17f1 + 0x1c1 * 0x16, -0x66b + -0x14 * -0x2d + 0x32e, 0x55 * 0x6b + 0x18f2 + -0x3c2f, 0x1ada + 0xded * -0x2 + -0xc1 * -0x2, -0x22f9 * 0x1 + -0x4d * -0x43 + 0xf56, 0x1 * 0x2615 + 0xcaa + -0x31ed * 0x1, 0xca * -0x1f + -0x2a1 * -0x6 + 0x2 * 0x493, 0x1f93 + 0xe68 + -0x2da4, -0x992 + 0x25b + 0x834, 0x80e * 0x2 + 0x19f4 + 0x1 * -0x2969, 0x10bf + -0x15 * 0x12f + 0x88b, -0x77c + 0x1 * -0x2315 + -0x155c * -0x2, -0x1f1d + 0x15a7 + 0xa4b, 0xbaf * -0x1 + -0x863 * 0x1 + 0x1a * 0xc6, 0x22 * -0x73 + -0x115b + -0x215f * -0x1, -0x100c + 0x207d * 0x1 + 0x19 * -0xa3, -0xcc2 + 0x132a + -0x5c5, -0x2449 + 0x1174 + 0x133d, 0x38c * -0x7 + -0x79 * -0x4e + -0xc07, -0xdd * 0x1 + -0x1935 + 0x1ac7 * 0x1, 0x8 * -0x418 + 0x16b3 + 0xa82, 0x1 * 0x22bb + 0x2 * 0xeb7 + -0x3fa9]);
const APHRODITE_BX = new Uint8Array([0x10c3 + -0x178d + 0x762, 0x1dc3 + -0x99 * 0x2f + 0x1 * -0x15b, -0x1 * -0x150f + -0x99f * -0x4 + 0xeb9 * -0x4, -0x1 * -0x21a9 + 0x1ecd + -0x3fc6, -0xdd7 * -0x2 + 0x4d0 * -0x5 + -0x2 * 0x157, 0x1b2b + -0xcfd * -0x1 + -0x27e5 * 0x1, 0x2f2 * 0xc + -0x1 * -0x443 + -0x276e, 0x1 * -0x2417 + 0x1 * -0x12ae + 0x1 * 0x3707, -0x71 + 0xc7 * -0x3 + 0x31c * 0x1, 0x926 + 0x931 * -0x3 + 0x1 * 0x12b2, 0xff + 0x1b24 + -0x1b40, -0x1e87 + -0x1f15 * 0x1 + -0x24e * -0x1b, 0x5 * 0x4d2 + 0x2489 + -0x3c47, 0xeb + 0x5ff + 0x55 * -0x14, 0x1f4e + -0xd8f + -0x10da, -0x13d * 0x3 + 0x9 * 0x1e9 + -0xd2e, 0x7 * 0x377 + 0x11a3 + 0x4 * -0xa58, -0x12f2 + 0x1e2 + 0x1199, -0x1b * -0x51 + 0x3cd * -0x5 + 0xb24, -0x1 * 0x319 + 0x736 * -0x4 + 0x20b7, -0x1 * 0x146e + 0x77 * -0xd + 0x1a86, -0x1 * -0x2f9 + 0x113b + -0x18b * 0xd, -0x537 + -0x10c3 * 0x1 + -0xb77 * -0x2, -0xc50 * -0x2 + -0x2261 + 0xa31 * 0x1, 0x1 * -0x6ab + -0x480 + 0xb37 * 0x1, -0x1 * -0x165a + -0xae5 * -0x2 + -0x2c09, 0xdf * -0x19 + 0x1269 + 0xc * 0x5d, 0x1096 + -0x1 * -0xcb + -0x109a, -0x19 * 0x134 + 0x1 * -0x47d + 0x236e, -0x413 * -0x8 + 0x1 * 0x157d + 0x13 * -0x2d2, 0xb13 + -0x132e + -0x484 * -0x2, -0x1e4f + 0x2630 + -0x7d0, 0x10ba + 0x17 * 0x57 + -0x184f, -0x3 * -0x5ed + 0x1877 + -0x2998, -0x1 * 0x128f + -0x11 * -0x1d5 + 0xfe * -0xc, 0x1044 + 0xf68 + -0x1f74, 0x1e9e + -0x3 * -0x3d5 + -0x297a, -0x3 * -0x83 + 0x259c * -0x1 + 0x24d3, 0x2056 * -0x1 + 0x425 + -0x3 * -0x9aa, -0x11 * 0x23e + 0x7af + 0x1f41, -0xaad + -0x1234 + -0x1 * -0x1dd7, 0x3 * 0x14b + 0x1 * -0xf27 + 0xbed, -0x2 * -0x529 + -0x2c5 + -0x6c7 * 0x1, -0x1 * 0x52e + 0xdf * 0x7 + -0x3a * 0x1, 0x21de + -0xc0e * 0x1 + 0x2b7 * -0x8, 0x1210 + 0x1 * -0x1949 + -0x15 * -0x59, 0x26ff + -0x1 * 0x291 + 0x23bc * -0x1, 0x25e7 * -0x1 + -0x16b5 + 0x3d99]);
let aphroditeRootKey = null;
let aphroditeWasmModule = null;
let aphroditeSession = null;
let aphroditeSessionPromise = null;
let aphroditeClockOffset = 0;
const VELORA_HOST_RE = /(^|\.)(vidmoly\.[a-z]+|embedsun\.cc)$/i;
const VELORA_MASTER_RE = /https:\/\/[^'"\s\\]+master\.m3u8[^'"\s\\]*/;
const VELORA_M3U8_RE = /https:\/\/[^'"\s\\]+\.m3u8[^'"\s\\]*/;

const VELORA_LM = [
    2353133474,
    -426706089 + 41805658 * -17 + 191 * 8556647,
    43989301 * 31 + 1905542255 + -1579903211,
    -4417915771 + 154400287 + 7070761589,
    163543 * -25537 + 7151799475 + 1094780632,
    -56513639 * 5 + -1970345290 + 3257876498,
    4999302280 + 286 * 2262055 + -2155169311,
    1707755483 + -789045301 * -1 + -1163261352,
];

const VELORA_BS = [
    -253186044 + 738 * 2336244,
    -732772840 * 9 + -2293923519 * 2 + 15125642110,
    1065745500 + 121624009 * -3,
    -34875829 * -17 + -1538256129 + 1688626909 * 2,
    -439866399 + 3 * -120798743 + 13 * 79159623,
    -2 * 2483479467 + -5866069851 + 13888145019,
    2723507 * 1362 + 1813252072 + -3596563354 * 1,
    5441088484 * -1 + 5815334374 + 2917995357 * 1,
];

const SILVIA_DS = [
    523 * -3325532 + 3347719936 + 1190446867 * 1,
    1253639 * 1281 + 195733 * 829 + 768690883 * -1,
    4295884454 + -579465926 + 311971501,
    206307893 + -14107871 * -65 + 332425418 * 3,
    103 * -6949283 + 252256547 + -894436184 * -1,
    2064173017 + 4509899656 + -776163 * 4143,
    -37 * -48444897 + 1 * -1022792227 + 12611814 * 52,
    -7092742 * -78 + 2903041979 * 1 + 13784919 * 38,
];

const SILVIA_LD = [
    332509892 + 226866522 * -1 + 101905982,
    1991188087 + -58738142 * -8,
    1339597342,
    13 * -77745969 + 1510512587 + 2570640027,
    3943634 * 122 + 2081666445 + -9611 * 80551,
    -259243547 * -5 + -541 * -9118745 + 43869473 * -57,
    764531087 * -1 + -619430632 + 1985961265,
    4340716608 + -470256076 + 6379 * -247849,
];

const SILVIA_MULT = 1137920351 * 1 + -74 * 4770503 + 2481586780;

const BASE_HEADERS = {
    Accept: 'application/json, text/plain, */*',
    Origin: VIDORA_ORIGIN,
    Referer: `${VIDORA_ORIGIN}/`,
    'User-Agent': USER_AGENT,
};

function rotl32(x, n) {
    return ((x << n) | (x >>> (32 - n))) >>> 0;
}

function hmacSha256(key, ...parts) {
    const h = crypto.createHmac('sha256', key);
    for (const part of parts) h.update(part);
    return h.digest();
}

function aes256ctr(key, iv, data) {
    const cipher = crypto.createCipheriv('aes-256-ctr', key, iv);
    return Buffer.concat([cipher.update(data), cipher.final()]);
}

function deriveSilviaKey() {
    const f = Uint32Array.from(SILVIA_LD);
    for (let i = 0; i < 96; i++) {
        const c = i & 7;
        const l = (c + (i >>> 3) + 1) & 7;
        f[c] = rotl32((f[c] + SILVIA_DS[l]) >>> 0, (i % 21) + 5) ^ Math.imul(f[(c + 5) & 7] | 1, SILVIA_MULT);
    }
    for (let i = 0; i < 8; i++) {
        f[i] += SILVIA_DS[(i * 5 + 1) & 7];
    }
    const out = Buffer.alloc(f.length * 4);
    for (let i = 0; i < f.length; i++) {
        out.writeUInt32BE(f[i], i * 4);
    }
    return out;
}

function aes256gcmEncrypt(key, iv, plaintext, aad) {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([ct, cipher.getAuthTag()]);
}

function aes256gcmDecrypt(key, iv, ctAndTag, aad = null) {
    if (ctAndTag.length < 16) return null;
    const ct = ctAndTag.subarray(0, ctAndTag.length - 16);
    const tag = ctAndTag.subarray(ctAndTag.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
}

function getAphroditeRootKey() {
    if (aphroditeRootKey) return aphroditeRootKey;
    const v = Buffer.alloc(32);
    const q = APHRODITE_LX.length;
    const xLen = APHRODITE_BX.length;
    for (let i = 0; i < 32; i++) {
        const s = APHRODITE_LX[(23 + i * 61) % q] ^ APHRODITE_BX[(i * 5 + 3) % xLen];
        const o = (i * 3 % 7) + 1;
        v[i] = (((s << o) | (s >> (8 - o))) & 0xff) ^ ((i * 29 + 91) & 0xff);
    }
    aphroditeRootKey = crypto.createHash('sha256').update(Buffer.concat([Buffer.from('aphrodite.a.v2', 'utf8'), v])).digest();
    return aphroditeRootKey;
}

function aphroditeNow() {
    return Math.floor(Date.now() / 1000) + aphroditeClockOffset;
}

async function getAphroditeWasmModule() {
    if (aphroditeWasmModule) return aphroditeWasmModule;
    const res = await fetch(APHRODITE_WASM_URL, {
        headers: {
            'User-Agent': USER_AGENT,
            Referer: `${VIDORA_ORIGIN}/`,
        },
        signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`WASM HTTP ${res.status}`);
    const bytes = await res.arrayBuffer();
    aphroditeWasmModule = await WebAssembly.compile(bytes);
    return aphroditeWasmModule;
}

async function solveAphroditePow(maxMs = 8000) {
    try {
        const chRes = await fetch(`${APHRODITE_BASE}/content/athenaxo/challenge`, {
            method: 'POST',
            headers: {
                ...BASE_HEADERS,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ c: 'a' }),
            signal: AbortSignal.timeout(10000),
        });
        if (!chRes.ok) return '';
        const ch = await chRes.json();
        if (!ch?.seed) return '';

        const mod = await getAphroditeWasmModule();
        const instantiated = await WebAssembly.instantiate(mod, {
            env: { h0: () => performance.now() },
        });
        const instance = instantiated.instance || instantiated;
        const exp = instance.exports;
        const seedBytes = Buffer.from(ch.seed, 'hex');
        const ptr = exp.a2();
        new Uint8Array(exp.memory.buffer).set(seedBytes, ptr);
        exp.a0(ch.diff, ch.mode);

        const start = performance.now();
        for (; ;) {
            const status = exp.a1(60);
            if (status === 1) {
                const mem = new Uint8Array(exp.memory.buffer);
                const nonceBytes = mem.slice(ptr, ptr + 8);
                let nonce = 0n;
                for (let i = 7; i >= 0; i--) {
                    nonce = (nonce << 8n) | BigInt(nonceBytes[i]);
                }
                return JSON.stringify({
                    seed: ch.seed,
                    diff: ch.diff,
                    mode: ch.mode,
                    exp: ch.exp,
                    tok: ch.tok,
                    nonce: nonce.toString(),
                    ms: Math.round(performance.now() - start),
                });
            }
            if (status === 2) continue;
            if (performance.now() - start > maxMs) return '';
        }
    } catch {
        return '';
    }
}

async function createAphroditeSession(retryCount = 0) {
    const rootKey = getAphroditeRootKey();
    const powToken = await solveAphroditePow(20000);
    const ts = aphroditeNow();
    const nonce = crypto.randomBytes(8).toString('hex');
    const sig = hmacSha256(rootKey, Buffer.from(`v2:a:${ts}:${nonce}`, 'utf8')).toString('hex');

    const res = await fetch(`${APHRODITE_BASE}/content/index`, {
        method: 'POST',
        headers: {
            ...BASE_HEADERS,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            c: 'a',
            ts,
            n: nonce,
            s: sig,
            t: powToken,
            e: powToken ? '' : 'pow_failed',
        }),
        signal: AbortSignal.timeout(12000),
    });

    if (res.status === 403 && retryCount < 1) {
        try {
            const err = await res.json();
            if (err?.error === 'ts' && err?.ts) {
                aphroditeClockOffset = Number(err.ts) - Math.floor(Date.now() / 1000);
                return await createAphroditeSession(retryCount + 1);
            }
        } catch { }
        return null;
    }

    if (!res.ok) return null;
    const body = await res.json();
    if (!body?.d) return null;

    const sealed = Buffer.from(body.d, 'hex');
    const sealKey = hmacSha256(rootKey, Buffer.from(`aphrodite-seal-v2|${ts}|${nonce}`, 'utf8'));
    const plain = aes256gcmDecrypt(sealKey, sealed.subarray(0, 12), sealed.subarray(12));
    if (!plain) return null;

    const data = JSON.parse(plain.toString('utf8'));
    if (data?.ts) {
        aphroditeClockOffset = Number(data.ts) - Math.floor(Date.now() / 1000);
    }
    return {
        sid: data.sid,
        skey: Buffer.from(data.skey, 'hex'),
        exp: Number(data.exp) || 0,
    };
}

async function getAphroditeSession() {
    if (aphroditeSession && aphroditeSession.exp - aphroditeNow() > 30) {
        return aphroditeSession;
    }
    if (!aphroditeSessionPromise) {
        aphroditeSessionPromise = createAphroditeSession().finally(() => {
            aphroditeSessionPromise = null;
        });
    }
    const session = await aphroditeSessionPromise;
    if (session) aphroditeSession = session;
    return session;
}

async function fetchAphrodite(id, type, s, e, retried = false) {
    try {
        const session = await getAphroditeSession();
        if (!session) return [];

        const path = type === 'tv'
            ? `/content/tv/${id}/${s ?? 1}/${e ?? 1}`
            : `/content/movie/${id}`;
        const ts = aphroditeNow();
        const nonce = crypto.randomBytes(8).toString('hex');
        const tag = hmacSha256(session.skey, Buffer.from(`v2:${session.sid}:${path}:${ts}:${nonce}`, 'utf8')).toString('hex');

        const res = await fetch(`${APHRODITE_BASE}${path}`, {
            headers: {
                ...BASE_HEADERS,
                'X-Az-Id': session.sid,
                'X-Az-Ts': String(ts),
                'X-Az-Nonce': nonce,
                'X-Az-Tag': tag,
            },
            signal: AbortSignal.timeout(15000),
        });

        if ((res.status === 401 || res.status === 403) && !retried) {
            aphroditeSession = null;
            return await fetchAphrodite(id, type, s, e, true);
        }
        if (!res.ok) return [];

        const data = await res.json();
        const url = data?.url;
        if (!data?.found || typeof url !== 'string' || !url.startsWith('http')) return [];

        return [{
            url,
            server: 'Vidora - Aphrodite',
            label: 'Aphrodite 4K',
            quality: 'Auto',
            type: data.type || (url.includes('.m3u8') ? 'hls' : 'mp4'),
            headers: {
                Referer: `${VIDORA_ORIGIN}/`,
                Origin: VIDORA_ORIGIN,
                'User-Agent': USER_AGENT,
            },
            _origRank: 2,
        }];
    } catch {
        return [];
    }
}

function deriveVeloraKey() {
    const o = new Uint32Array(8);
    for (let i = 0; i < 8; i++) {
        o[i] = VELORA_LM[(i * 5 + 2) & 7] ^ rotl32(VELORA_BS[i], 2 * i + 3);
    }
    for (let i = 0; i < 88; i++) {
        const c = (i * 5) & 7;
        o[c] = rotl32((o[c] + (o[(c + 3) & 7] ^ VELORA_BS[i & 7])) >>> 0, (i % 25) + 3);
        o[(c + 6) & 7] ^= Math.imul((o[c] + VELORA_LM[(i >>> 3) & 7]) >>> 0, 668265263);
    }
    for (let i = 0; i < 8; i++) {
        o[i] += VELORA_LM[7 - i];
    }
    const out = Buffer.alloc(o.length * 4);
    for (let i = 0; i < o.length; i++) {
        out.writeUInt32BE(o[i], i * 4);
    }
    return out;
}

function getQualityWeight(quality) {
    const s = String(quality || '').toLowerCase();
    if (s.includes('2160') || s.includes('4k')) return 2160;
    if (s.includes('1440') || s.includes('2k')) return 1440;
    if (s.includes('1080')) return 1080;
    if (s.includes('720')) return 720;
    if (s.includes('480')) return 480;
    if (s.includes('360')) return 360;
    if (s === 'auto') return 100;
    const m = s.match(/(\d+)p?/);
    if (m) return parseInt(m[1], 10);
    return 1;
}

function buildStreamParams(id, type, s, e) {
    const params = new URLSearchParams({
        tmdbId: String(id),
        type,
    });
    if (type === 'tv') {
        params.set('season', String(s ?? 1));
        params.set('episodeId', String(e ?? 1));
    }
    return params;
}

function mapTrackList(tracks, serverName) {
    if (!Array.isArray(tracks)) return [];
    return tracks
        .filter(t => t && typeof t.url === 'string' && t.url.startsWith('http'))
        .map(t => {
            const quality = t.quality || 'Auto';
            const lang = t.lang || 'Original';
            const isOriginal = t.mode === 'original' || /^original$/i.test(lang);
            const suffix = !isOriginal && lang ? ` (${lang})` : '';
            const type = t.kind || (t.url.includes('.m3u8') ? 'hls' : (t.url.includes('.mpd') ? 'dash' : 'mp4'));
            return {
                url: t.url,
                server: `Vidora - ${serverName}${suffix}`,
                label: t.label || `${serverName} ${quality}${suffix}`,
                quality,
                type,
                headers: {
                    Referer: `${VIDORA_ORIGIN}/`,
                    Origin: VIDORA_ORIGIN,
                    'User-Agent': USER_AGENT,
                },
                ...(lang ? { audio: lang } : {}),
                _origRank: isOriginal ? 1 : 0,
            };
        });
}

async function fetchLyra(id, type, s, e) {
    try {
        const params = buildStreamParams(id, type, s, e);
        const res = await fetch(`${STREAM_BASE}/mbox?${params.toString()}`, {
            headers: BASE_HEADERS,
            signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) return [];
        const data = await res.json();
        return mapTrackList(data?.tracks, 'Lyra');
    } catch {
        return [];
    }
}

async function fetchAbigail(id, type, s, e) {
    try {
        const params = buildStreamParams(id, type, s, e);
        const res = await fetch(`${STREAM_BASE}/vidbox?${params.toString()}`, {
            headers: BASE_HEADERS,
            signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) return [];
        const data = await res.json();
        const url = data?.sources?.vidbox?.url;
        if (typeof url !== 'string' || !url.startsWith('http')) return [];
        return [{
            url,
            server: 'Vidora - Abigail',
            label: 'Abigail',
            quality: 'Auto',
            type: url.includes('.m3u8') ? 'hls' : 'mp4',
            headers: {
                Referer: `${VIDORA_ORIGIN}/`,
                Origin: VIDORA_ORIGIN,
                'User-Agent': USER_AGENT,
            },
            _origRank: 1,
        }];
    } catch {
        return [];
    }
}

async function fetchSilvia(id, type, s, e) {
    try {
        const payload = {
            tmdbId: String(id),
            type,
        };
        if (type === 'tv') {
            payload.season = String(s ?? 1);
            payload.episodeId = String(e ?? 1);
        }

        const rootKey = deriveSilviaKey();
        const clientNonce = crypto.randomBytes(32);

        const helloRes = await fetch(`${SILVIA_BASE}/hello`, {
            method: 'POST',
            headers: {
                ...BASE_HEADERS,
                'Content-Type': 'text/plain',
                'X-Si-P': hmacSha256(rootKey, Buffer.from('hello'), clientNonce).toString('hex'),
            },
            body: clientNonce.toString('hex'),
            cache: 'no-store',
            signal: AbortSignal.timeout(10000),
        });
        if (!helloRes.ok) return [];

        const serverToken = (await helloRes.text()).trim();
        if (!serverToken) return [];

        const shared = hmacSha256(rootKey, clientNonce, Buffer.from(serverToken, 'base64url'));
        const encKey = hmacSha256(shared, Buffer.from('u'));
        const decKey = hmacSha256(shared, Buffer.from('d'));
        const macKey = hmacSha256(shared, Buffer.from('t'));

        const iv = crypto.randomBytes(16);
        const rawJson = JSON.stringify(payload);
        const padded = rawJson.padEnd(Math.ceil((rawJson.length + 1) / 256) * 256, ' ');
        const ciphertext = aes256ctr(encKey, iv, Buffer.from(padded, 'utf8'));

        const res = await fetch(SILVIA_BASE, {
            method: 'POST',
            headers: {
                ...BASE_HEADERS,
                'Content-Type': 'application/json',
                'X-Si-S': serverToken,
                'X-Si-C': clientNonce.toString('hex'),
            },
            body: JSON.stringify({
                p: Buffer.concat([iv, ciphertext]).toString('base64url'),
                h: hmacSha256(macKey, Buffer.from('u'), iv, ciphertext).toString('hex'),
            }),
            cache: 'no-store',
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return [];

        const body = await res.json();
        const decoded = Buffer.from(body?.p || '', 'base64url');
        if (decoded.length < 16) return [];

        const resIv = decoded.subarray(0, 16);
        const resCt = decoded.subarray(16);
        const expectedTag = hmacSha256(macKey, Buffer.from('d'), resIv, resCt);
        const actualTag = Buffer.from(body?.h || '', 'hex');
        if (expectedTag.length !== actualTag.length || !crypto.timingSafeEqual(expectedTag, actualTag)) {
            return [];
        }

        const data = JSON.parse(aes256ctr(decKey, resIv, resCt).toString('utf8'));
        if (!data?.found) return [];

        const srcObj = data.sources && typeof data.sources === 'object' ? Object.values(data.sources) : [];
        const urls = [];
        for (const entry of srcObj) {
            const url = entry?.url;
            if (typeof url === 'string' && url.startsWith('http')) {
                urls.push({
                    url,
                    server: 'Vidora - Silvia',
                    label: entry.label || 'Silvia',
                    quality: 'Auto',
                    type: url.includes('.m3u8') ? 'hls' : 'mp4',
                    headers: {
                        Referer: `${VIDORA_ORIGIN}/`,
                        Origin: VIDORA_ORIGIN,
                        'User-Agent': USER_AGENT,
                    },
                    _origRank: 1,
                });
            }
        }
        return urls;
    } catch {
        return [];
    }
}

async function fetchSelene(id, type, s, e, meta) {
    try {
        const params = new URLSearchParams({
            type,
            tmdbId: String(id),
        });
        if (meta?.title) params.set('title', meta.title);
        if (meta?.year) params.set('year', String(meta.year));
        if (type === 'tv') {
            params.set('season', String(s ?? 1));
            params.set('episode', String(e ?? 1));
        }

        const res = await fetch(`${SELENE_BASE}?${params.toString()}`, {
            headers: BASE_HEADERS,
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return [];
        const data = await res.json();
        if (!data?.found) return [];

        if (Array.isArray(data.streams)) {
            const results = [];
            for (let i = 0; i < data.streams.length; i++) {
                const tracks = data.streams[i]?.tracks;
                results.push(...mapTrackList(tracks, `Selene ${i + 1}`));
            }
            return results;
        }
        return mapTrackList(data.tracks, 'Selene');
    } catch {
        return [];
    }
}

async function fetchVelora(id, type, s, e, meta) {
    try {
        if (!meta?.title) return [];
        const payload = {
            title: meta.title,
            type,
        };
        if (meta.year) payload.year = String(meta.year);
        if (type === 'tv') {
            payload.season = String(s ?? 1);
            payload.episodeId = String(e ?? 1);
        }

        const rootKey = deriveVeloraKey();
        const nonceRes = await fetch(`${VELORA_BASE}/n`, {
            headers: BASE_HEADERS,
            cache: 'no-store',
            signal: AbortSignal.timeout(10000),
        });
        if (!nonceRes.ok) return [];

        const nonceStr = (await nonceRes.text()).trim();
        if (!nonceStr) return [];
        const nonce = Buffer.from(nonceStr, 'base64url');

        const iv = crypto.randomBytes(12);
        const encKey = hmacSha256(rootKey, Buffer.from('up'), nonce);
        const sealed = aes256gcmEncrypt(encKey, iv, Buffer.from(JSON.stringify(payload), 'utf8'), nonce);

        const res = await fetch(VELORA_BASE, {
            method: 'POST',
            headers: {
                ...BASE_HEADERS,
                'Content-Type': 'text/plain',
                'X-Ve-N': nonceStr,
            },
            body: Buffer.concat([iv, sealed]).toString('base64url'),
            cache: 'no-store',
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return [];

        const rawResp = Buffer.from((await res.text()).trim(), 'base64url');
        if (rawResp.length < 28) return [];
        const resIv = rawResp.subarray(0, 12);
        const resBody = rawResp.subarray(12);

        let data = null;
        for (const label of ['dn', 'down', 'dl', 'd']) {
            try {
                const decKey = hmacSha256(rootKey, Buffer.from(label), nonce);
                const plain = aes256gcmDecrypt(decKey, resIv, resBody, nonce);
                if (plain) {
                    data = JSON.parse(plain.toString('utf8'));
                    break;
                }
            } catch { }
        }
        if (!data?.found || !Array.isArray(data.embeds)) return [];

        const urls = [];
        for (const embed of data.embeds) {
            const embedUrl = embed?.url;
            if (typeof embedUrl !== 'string') continue;
            let host = '';
            try {
                host = new URL(embedUrl).hostname;
            } catch {
                continue;
            }
            if (!VELORA_HOST_RE.test(host)) continue;
            try {
                const pageRes = await fetch(embedUrl, {
                    headers: { 'User-Agent': USER_AGENT },
                    signal: AbortSignal.timeout(12000),
                });
                if (!pageRes.ok) continue;
                const html = await pageRes.text();
                const m = html.match(VELORA_MASTER_RE) || html.match(VELORA_M3U8_RE);
                if (m?.[0]) {
                    urls.push({
                        url: m[0],
                        server: 'Vidora - Velora',
                        label: 'Velora',
                        quality: 'Auto',
                        type: 'hls',
                        headers: {
                            Referer: `${VIDORA_ORIGIN}/`,
                            Origin: VIDORA_ORIGIN,
                            'User-Agent': USER_AGENT,
                        },
                        _origRank: 1,
                    });
                }
            } catch { }
        }
        return urls;
    } catch {
        return [];
    }
}

export async function getStream(args) {
    const { id, s, e, tmdbApiKey } = args || {};
    if (!id) return null;

    const isTv = s != null && e != null;
    const type = isTv ? 'tv' : 'movie';
    const meta = await getTmdbMetadata(id, isTv, tmdbApiKey);

    const results = await Promise.allSettled([
        fetchAphrodite(id, type, s, e),
        fetchLyra(id, type, s, e),
        fetchSilvia(id, type, s, e),
        fetchVelora(id, type, s, e, meta),
        fetchAbigail(id, type, s, e),
        fetchSelene(id, type, s, e, meta),
    ]);

    const seen = new Set();
    const streams = [];
    for (const r of results) {
        if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
        for (const item of r.value) {
            if (!item?.url || seen.has(item.url)) continue;
            seen.add(item.url);
            streams.push(item);
        }
    }

    if (!streams.length) return null;

    streams.sort((a, b) => {
        if (b._origRank !== a._origRank) return b._origRank - a._origRank;
        return getQualityWeight(b.quality) - getQualityWeight(a.quality);
    });

    const cleaned = streams.map(({ _origRank, ...rest }) => rest);
    return formatStreamResult(cleaned);
}